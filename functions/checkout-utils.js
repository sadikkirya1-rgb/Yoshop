const MAX_CHECKOUT_WRITES = 500;

function normalizeCheckoutRequest(data = {}) {
	const transaction = data?.transaction;
	if (!transaction || typeof transaction !== "object" || Array.isArray(transaction)) {
		throw new Error("A transaction object is required.");
	}

	const id = String(transaction.id || transaction.recordId || "").trim();
	const recordId = String(transaction.recordId || transaction.id || "").trim();
	if (!id || id !== recordId || id.includes("/") || id.length > 128) {
		throw new Error("A valid, matching transaction ID and record ID are required.");
	}
	if (!Array.isArray(transaction.items) || transaction.items.length === 0 || transaction.items.length > 300) {
		throw new Error("Checkout must contain between 1 and 300 line items.");
	}
	if (!Number.isFinite(Number(transaction.total)) || Number(transaction.total) < 0) {
		throw new Error("Checkout total must be a non-negative number.");
	}

	const deductionsByProduct = new Map();
	const inputDeductions = data.stockDeductions === undefined ? [] : data.stockDeductions;
	if (!Array.isArray(inputDeductions) || inputDeductions.length > 200) {
		throw new Error("Stock deductions must be an array of at most 200 products.");
	}
	inputDeductions.forEach(deduction => {
		const productId = String(deduction?.productId || "").trim();
		const quantity = Number(deduction?.quantity);
		if (!productId || productId.includes("/") || productId.length > 128
			|| !Number.isFinite(quantity) || quantity <= 0) {
			throw new Error("Each stock deduction needs a valid product ID and positive quantity.");
		}

		const batchAllocations = deduction.batchAllocations === undefined ? [] : deduction.batchAllocations;
		if (!Array.isArray(batchAllocations)) {
			throw new Error("Pharmacy batch allocations must be an array.");
		}
		const normalizedAllocations = batchAllocations.map(allocation => {
			const batchId = String(allocation?.batchId || "").trim();
			const batchQuantity = Number(allocation?.quantity);
			if (!batchId || batchId.includes("/") || !Number.isFinite(batchQuantity) || batchQuantity <= 0) {
				throw new Error("Each batch allocation needs a valid batch ID and positive quantity.");
			}
			return {
				batchId,
				batchNumber: String(allocation.batchNumber || ""),
				expiryDate: String(allocation.expiryDate || ""),
				quantity: batchQuantity
			};
		});
		if (normalizedAllocations.length > 0) {
			const allocatedQuantity = normalizedAllocations.reduce((sum, allocation) => sum + allocation.quantity, 0);
			if (Math.abs(allocatedQuantity - quantity) > 0.000001) {
				throw new Error("Batch allocations must equal the stock deduction quantity.");
			}
		}

		const current = deductionsByProduct.get(productId) || {
			productId,
			productName: String(deduction.productName || ""),
			quantity: 0,
			batchAllocations: []
		};
		current.quantity += quantity;
		current.batchAllocations.push(...normalizedAllocations);
		deductionsByProduct.set(productId, current);
	});

	const stockDeductions = [...deductionsByProduct.values()];
	if (transaction.items.length + stockDeductions.length + 2 > MAX_CHECKOUT_WRITES) {
		throw new Error("Checkout exceeds Firestore's atomic write limit.");
	}

	return {
		transaction: { ...transaction, id, recordId },
		stockDeductions
	};
}

module.exports = {
	MAX_CHECKOUT_WRITES,
	normalizeCheckoutRequest
};
