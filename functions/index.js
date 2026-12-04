/**
 * Import function triggers from their respective submodules:
 *
 * const {onCall} = require("firebase-functions/v2/https");
 * const {onDocumentWritten} = require("firebase-functions/v2/firestore");
 *
 * See a full list of supported triggers at https://firebase.google.com/docs/functions
 */

const {setGlobalOptions} = require("firebase-functions");
const {onCall, HttpsError} = require("firebase-functions/v2/https");
const {onSchedule} = require("firebase-functions/v2/scheduler");
const {defineSecret, defineString} = require("firebase-functions/params");
const functionsV1 = require("firebase-functions/v1");
const admin = require("firebase-admin");
const {getFirestore} = require("firebase-admin/firestore");
const logger = require("firebase-functions/logger");
const sgMail = require("@sendgrid/mail");
const {normalizeCheckoutRequest} = require("./checkout-utils");
const {buildFirestoreBackupPrefix} = require("./firestore-backup-utils");

admin.initializeApp({storageBucket: "yoshop-b502f.firebasestorage.app"});
const db = getFirestore(admin.app(), "yoshop");
const bucket = admin.storage().bucket();

const MASTER_ADMIN_UID = "Y0N3Ny1AX9VZEQb6AdRwhK8xpkg2";
const MASTER_ADMIN_EMAIL = "sadikkirya@gmail.com";
const SENDGRID_API_KEY = defineSecret("SENDGRID_API_KEY");
const FIRESTORE_BACKUP_BUCKET = defineString("FIRESTORE_BACKUP_BUCKET", {
	default: "yoshop-b502f.firebasestorage.app"
});
const callableOptions = {
	region: "us-central1",
	// Callable handlers still enforce Firebase Auth and operation-level permissions.
	cors: true
};
function isAppAdmin(request) {
	const auth = request.auth;
	return Boolean(auth && (
		auth.uid === MASTER_ADMIN_UID ||
		String(auth.token?.email || "").toLowerCase() === MASTER_ADMIN_EMAIL
	));
}

function assertCanDeleteAccount(request, uid) {
	if (!request.auth || (request.auth.uid !== uid && !isAppAdmin(request))) {
		throw new HttpsError("permission-denied", "You are not allowed to delete this account.");
	}
}

function getBusinessNumber(value) {
	const match = String(value || "").trim().match(/^yoshop-(\d+)$/i);
	return match ? Number.parseInt(match[1], 10) : null;
}

exports.getNextBusinessId = onCall(callableOptions, async (request) => {
	if (!request.auth) {
		throw new HttpsError("unauthenticated", "You must be signed in to allocate an account ID.");
	}

	const allocatorRef = db.collection("system").doc("businessIdAllocator");
	return db.runTransaction(async (transaction) => {
		const allocatorSnap = await transaction.get(allocatorRef);
		const allocatorData = allocatorSnap.data() || {};
		const allocatedNumber = getBusinessNumber(allocatorData.lastAllocated);
		let lastAllocatedNumber = allocatedNumber || 0;
		if (allocatorData.initialized !== true || allocatedNumber === null) {
			const usersSnap = await transaction.get(db.collection("users").select("businessId", "shopId"));
			usersSnap.forEach((userDoc) => {
				const data = userDoc.data() || {};
				const number = getBusinessNumber(data.businessId || data.shopId);
				if (number !== null) lastAllocatedNumber = Math.max(lastAllocatedNumber, number);
			});
		}

		const nextNumber = lastAllocatedNumber + 1;
		const businessId = `yoshop-${String(nextNumber).padStart(3, "0")}`;
		transaction.set(allocatorRef, {
			lastAllocated: businessId,
			initialized: true,
			updatedAt: admin.firestore.FieldValue.serverTimestamp()
		}, {merge: true});
		return {businessId};
	});
});

async function deleteTenantData(uid) {
	const normalizedUid = String(uid || "").trim();
	if (!normalizedUid) return null;

	const userRef = db.collection("users").doc(normalizedUid);
	const userSnap = await userRef.get();
	const userData = userSnap.exists ? userSnap.data() || {} : {};
	const profileRef = userRef.collection("data").doc("shop_profile");
	const profileSnap = await profileRef.get();
	const profileData = profileSnap.exists ? profileSnap.data() || {} : {};
	const businessId = userData.businessId || userData.shopId || profileData.businessId || profileData.shopId || profileData.settings?.businessId;

	await db.recursiveDelete(userRef);

	const storagePrefixes = [`users/${normalizedUid}/`];
	if (businessId) storagePrefixes.push(`shops/${businessId}/`);
	await Promise.all(storagePrefixes.map((prefix) => bucket.deleteFiles({prefix})));
	return businessId || null;
}

exports.deleteAccountCompletely = onCall(callableOptions, async (request) => {
	const uid = String(request.data?.uid || "").trim();
	if (!uid) throw new HttpsError("invalid-argument", "A user UID is required.");
	if (uid === MASTER_ADMIN_UID) {
		throw new HttpsError("failed-precondition", "The master administrator account cannot be deleted here.");
	}
	assertCanDeleteAccount(request, uid);

	const businessId = await deleteTenantData(uid);

	try {
		await admin.auth().deleteUser(uid);
	} catch (error) {
		if (error.code !== "auth/user-not-found") throw error;
	}

	logger.info("Deleted account and tenant data", {uid, businessId: businessId || null});
	return {deleted: true, uid, businessId: businessId || null};
});

exports.sendCustomerNotificationEmail = onCall({
	...callableOptions,
	secrets: [SENDGRID_API_KEY]
}, async (request) => {
	if (!request.auth) {
		throw new HttpsError("unauthenticated", "You must be signed in to send customer emails.");
	}

	const to = String(request.data?.to || "").trim();
	const subject = String(request.data?.subject || "YoShop update").trim() || "YoShop update";
	const message = String(request.data?.message || "").trim();
	const customerName = String(request.data?.customerName || "Customer").trim() || "Customer";

	if (!to) {
		throw new HttpsError("invalid-argument", "A recipient email address is required.");
	}
	if (!message) {
		throw new HttpsError("invalid-argument", "A message body is required.");
	}

	const sendgridApiKey = SENDGRID_API_KEY.value();
	const fromEmail = String(request.data?.fromEmail || process.env.EMAIL_FROM || "").trim();

	if (!sendgridApiKey) {
		throw new HttpsError(
			"failed-precondition",
			"Email delivery is not configured yet. Set the SENDGRID_API_KEY Firebase Functions secret before using automated customer emails."
		);
	}
	if (!fromEmail) {
		throw new HttpsError(
			"failed-precondition",
			"Add a customer email sender in Settings, or configure EMAIL_FROM in the Firebase Functions environment."
		);
	}
	if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(fromEmail)) {
		throw new HttpsError("invalid-argument", "A valid sender email address is required.");
	}

	try {
		sgMail.setApiKey(sendgridApiKey);
		await sgMail.send({
			to,
			from: fromEmail,
			replyTo: fromEmail,
			subject: subject || `YoShop update for ${customerName}`,
			text: message,
			html: `<p>${message.replace(/\n/g, "<br>")}</p>`
		});

		logger.info("Sent customer notification email", {to, subject, customerName});
		return {success: true, recipient: to};
	} catch (error) {
		logger.error("Failed to send customer notification email", {error: error.message, to, subject, customerName});
		throw new HttpsError("internal", error.message || "Failed to send customer notification email.");
	}
});

function sanitizeCheckoutData(value) {
	if (value === undefined) return null;
	if (value === null || typeof value !== "object") return value;
	if (value instanceof Date) return value.toISOString();
	if (Array.isArray(value)) return value.map(sanitizeCheckoutData);
	const output = {};
	Object.keys(value).forEach((key) => {
		output[key] = sanitizeCheckoutData(value[key]);
	});
	return output;
}

exports.commitCheckout = onCall({
	...callableOptions,
	timeoutSeconds: 120
}, async (request) => {
	if (!request.auth) {
		throw new HttpsError("unauthenticated", "Sign in before syncing a checkout.");
	}

	let checkout;
	try {
		checkout = normalizeCheckoutRequest(request.data || {});
	} catch (error) {
		throw new HttpsError("invalid-argument", error.message);
	}

	const uid = request.auth.uid;
	const sale = checkout.transaction;
	if (String(sale.orderStatus || "").toLowerCase() === "draft") {
		throw new HttpsError("failed-precondition", "Draft invoices cannot be committed as paid checkouts.");
	}

	const saleRef = db.collection("users").doc(uid).collection("transactions").doc(sale.id);
	const itemRefs = sale.items.map((_, index) => (
		db.collection("users").doc(uid).collection("sale_items").doc(`${sale.id}-item-${index + 1}`)
	));
	const paymentRef = db.collection("users").doc(uid).collection("payments").doc(`${sale.id}-payment-1`);
	const productRefs = checkout.stockDeductions.map((deduction) => (
		db.collection("users").doc(uid).collection("products").doc(deduction.productId)
	));

	try {
		const result = await db.runTransaction(async (transaction) => {
			const snapshots = await Promise.all([
				transaction.get(saleRef),
				...productRefs.map((productRef) => transaction.get(productRef))
			]);
			const existingSale = snapshots[0];
			if (existingSale.exists) {
				return {committed: true, duplicate: true, saleId: sale.id};
			}

			const now = new Date().toISOString();
			const productUpdates = checkout.stockDeductions.map((deduction, index) => {
				const productSnapshot = snapshots[index + 1];
				const product = productSnapshot.exists ? productSnapshot.data() || {} : null;
				if (!product || product.deleted === true) {
					throw new HttpsError("failed-precondition", `Product ${deduction.productName || deduction.productId} is no longer available.`, {
						reason: "inventory_conflict",
						productId: deduction.productId,
						productName: deduction.productName,
						available: 0,
						requested: deduction.quantity
					});
				}

				if (deduction.batchAllocations.length > 0) {
					if (!Array.isArray(product.pharmacyBatches)) {
						throw new HttpsError("failed-precondition", "Medicine batch data changed on another register.", {
							reason: "inventory_conflict",
							productId: deduction.productId,
							productName: deduction.productName,
							available: 0,
							requested: deduction.quantity
						});
					}

					const batches = product.pharmacyBatches.map((batch) => ({...batch}));
					for (const allocation of deduction.batchAllocations) {
						const batch = batches.find((entry) => String(entry.id || "") === allocation.batchId);
						const available = Number(batch?.quantity);
						const expired = !batch || String(batch.expiryDate || "") < now.slice(0, 10);
						if (
							!batch ||
							expired ||
							!Number.isFinite(available) ||
							available < allocation.quantity ||
							(allocation.batchNumber && String(batch.batchNumber || "") !== allocation.batchNumber) ||
							(allocation.expiryDate && String(batch.expiryDate || "") !== allocation.expiryDate)
						) {
							throw new HttpsError("failed-precondition", "Medicine batch availability changed on another register.", {
								reason: "inventory_conflict",
								productId: deduction.productId,
								productName: deduction.productName,
								available: Number.isFinite(available) ? available : 0,
								requested: allocation.quantity,
								batchId: allocation.batchId
							});
						}
						batch.quantity = available - allocation.quantity;
					}

					const remainingBatches = batches.filter((batch) => Number(batch.quantity) > 0);
					const stock = remainingBatches.reduce((sum, batch) => sum + (Number(batch.quantity) || 0), 0);
					return {
						ref: productRefs[index],
						data: {
							pharmacyBatches: remainingBatches,
							stock,
							stockUpdatedAt: now,
							updatedAt: now,
							version: Number(product.version || 0) + 1,
							syncStatus: "synced",
							lastSyncAt: now,
							lastSyncedAt: now
						}
					};
				}

				const available = Number(product.stock);
				if (!Number.isFinite(available) || available < deduction.quantity) {
					throw new HttpsError("failed-precondition", `Insufficient stock for ${deduction.productName || deduction.productId}.`, {
						reason: "inventory_conflict",
						productId: deduction.productId,
						productName: deduction.productName,
						available: Number.isFinite(available) ? available : 0,
						requested: deduction.quantity
					});
				}
				return {
					ref: productRefs[index],
					data: {
						stock: available - deduction.quantity,
						stockUpdatedAt: now,
						updatedAt: now,
						version: Number(product.version || 0) + 1,
						syncStatus: "synced",
						lastSyncAt: now,
						lastSyncedAt: now
					}
				};
			});

			const saleData = {...sale};
			delete saleData.operation;
			delete saleData.stockDeductions;
			const cleanSale = sanitizeCheckoutData({
				...saleData,
				id: sale.id,
				recordId: sale.id,
				businessId: uid,
				userId: uid,
				synced: true,
				syncStatus: "synced",
				syncCommitId: sale.id,
				stockCommittedAt: now,
				lastSyncAt: now,
				lastSyncedAt: now
			});

			productUpdates.forEach((update) => transaction.set(update.ref, update.data, {merge: true}));
			transaction.set(saleRef, cleanSale, {merge: true});
			sale.items.forEach((item, index) => {
				const quantity = Number(item.qty || item.quantity || 0);
				const unitPrice = Number(item.price || 0);
				transaction.set(itemRefs[index], sanitizeCheckoutData({
					id: `${sale.id}-item-${index + 1}`,
					recordId: `${sale.id}-item-${index + 1}`,
					saleId: sale.id,
					productName: item.name || item.productName || "",
					productId: item.productId || item.recordId || item.id || "",
					qty: quantity,
					unitPrice,
					lineTotal: quantity * unitPrice,
					notes: item.notes || "",
					date: sale.date || now,
					businessId: uid,
					userId: uid,
					staffId: sale.staffId || "system",
					syncStatus: "synced",
					lastSyncAt: now
				}), {merge: true});
			});
			transaction.set(paymentRef, sanitizeCheckoutData({
				id: `${sale.id}-payment-1`,
				recordId: `${sale.id}-payment-1`,
				saleId: sale.id,
				amount: Number(sale.total || 0),
				method: sale.paymentMethod || "Cash",
				status: "paid",
				date: sale.date || now,
				businessId: uid,
				userId: uid,
				staffId: sale.staffId || "system",
				syncStatus: "synced",
				lastSyncAt: now
			}), {merge: true});

			return {committed: true, duplicate: false, saleId: sale.id};
		});

		logger.info("Committed checkout atomically", {
			uid,
			saleId: sale.id,
			duplicate: result.duplicate,
			stockItems: checkout.stockDeductions.length
		});
		return result;
	} catch (error) {
		if (error instanceof HttpsError) throw error;
		logger.error("Atomic checkout failed", {uid, saleId: sale.id, error: error.message});
		throw new HttpsError("unavailable", "Checkout could not be committed. It remains queued for retry.");
	}
});

exports.backupFirestoreDatabase = onSchedule({
	schedule: "0 2 * * *",
	timeZone: "Etc/UTC",
	region: "us-central1",
	timeoutSeconds: 540,
	memory: "256MiB"
}, async () => {
	const projectId = admin.app().options.projectId || process.env.GCLOUD_PROJECT;
	const databaseId = "yoshop";
	const outputUriPrefix = buildFirestoreBackupPrefix({
		projectId,
		databaseId,
		bucket: FIRESTORE_BACKUP_BUCKET.value(),
		timestamp: new Date().toISOString().replace(/[:.]/g, "-"),
		backupId: require("crypto").randomUUID()
	});
	const credential = admin.credential.applicationDefault();
	const token = await credential.getAccessToken();
	if (!token?.access_token) {
		throw new Error("Could not obtain an identity token for the Firestore export API.");
	}
	const baseUrl = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/databases/${encodeURIComponent(databaseId)}`;
	const headers = {
		Authorization: `Bearer ${token.access_token}`,
		"Content-Type": "application/json"
	};
	const exportResponse = await fetch(`${baseUrl}:exportDocuments`, {
		method: "POST",
		headers,
		body: JSON.stringify({outputUriPrefix})
	});
	const exportOperation = await exportResponse.json();
	if (!exportResponse.ok || !exportOperation.name) {
		throw new Error(`Firestore export could not start: ${exportOperation.error?.message || exportResponse.statusText}`);
	}

	const deadline = Date.now() + 8 * 60 * 1000;
	while (Date.now() < deadline) {
		const operationResponse = await fetch(`https://firestore.googleapis.com/v1/${exportOperation.name}`, {headers});
		const operation = await operationResponse.json();
		if (!operationResponse.ok) {
			throw new Error(`Could not check Firestore export status: ${operation.error?.message || operationResponse.statusText}`);
		}
		if (operation.done) {
			if (operation.error) {
				throw new Error(`Firestore export failed: ${operation.error.message || "Unknown export error"}`);
			}
			logger.info("Firestore export completed", {
				projectId,
				databaseId,
				outputUriPrefix,
				operationName: exportOperation.name
			});
			return;
		}
		await new Promise((resolve) => setTimeout(resolve, 10_000));
	}

	throw new Error(`Firestore export did not finish within eight minutes: ${exportOperation.name}`);
});

// Also clean tenant data when an administrator deletes a user directly in Firebase Auth.
exports.cleanupDeletedUserData = functionsV1.runWith({
	runtime: "nodejs22",
	region: "us-central1",
}).auth.user().onDelete(async (user) => {
	const businessId = await deleteTenantData(user.uid);
	logger.info("Cleaned data for Auth-deleted account", {uid: user.uid, businessId});
});

// For cost control, you can set the maximum number of containers that can be
// running at the same time. This helps mitigate the impact of unexpected
// traffic spikes by instead downgrading performance. This limit is a
// per-function limit. You can override the limit for each function using the
// `maxInstances` option in the function's options, e.g.
// `onRequest({ maxInstances: 5 }, (req, res) => { ... })`.
// NOTE: setGlobalOptions does not apply to functions using the v1 API. V1
// functions should each use functions.runWith({ maxInstances: 10 }) instead.
// In the v1 API, each function can only serve one request per container, so
// this will be the maximum concurrent request count.
setGlobalOptions({ maxInstances: 10 });

// Create and deploy your first functions
// https://firebase.google.com/docs/functions/get-started

// exports.helloWorld = onRequest((request, response) => {
//   logger.info("Hello logs!", {structuredData: true});
//   response.send("Hello from Firebase!");
// });
