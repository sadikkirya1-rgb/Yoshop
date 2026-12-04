function buildFirestoreBackupPrefix({projectId, databaseId, bucket, timestamp, backupId}) {
	const normalizedProjectId = String(projectId || "").trim();
	const normalizedDatabaseId = String(databaseId || "").trim();
	const normalizedBucket = String(bucket || "").trim().replace(/^gs:\/\//i, "").replace(/\/+$/, "");
	const normalizedTimestamp = String(timestamp || "").trim();
	const normalizedBackupId = String(backupId || "").trim();

	if (!normalizedProjectId || !normalizedDatabaseId || !normalizedBucket || !normalizedTimestamp || !normalizedBackupId) {
		throw new Error("Project, database, bucket, timestamp, and backup ID are required.");
	}
	if (normalizedBucket.includes("/") || normalizedBucket.includes("..")) {
		throw new Error("A valid Cloud Storage bucket name is required.");
	}
	if (!/^[a-zA-Z0-9._-]+$/.test(normalizedTimestamp) || !/^[a-zA-Z0-9-]+$/.test(normalizedBackupId)) {
		throw new Error("Backup path components contain unsupported characters.");
	}

	return `gs://${normalizedBucket}/firestore-${normalizedDatabaseId}/${normalizedTimestamp}-${normalizedBackupId}`;
}

module.exports = {buildFirestoreBackupPrefix};
