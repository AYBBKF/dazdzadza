/**
 * Firebase Admin / Firestore integration.
 *
 * This is the ONLY place in the codebase that touches Firebase credentials or
 * reads raw website documents (including the sensitive `apiToken` field).
 * Every other module must go through the helpers exported here, and must use
 * `sanitizeWebsite()` before returning any website data to an MCP client.
 *
 * Firestore collection: "websites"
 * Document fields (see README.md for the full schema):
 *   id, userId, websiteName, websiteUrl, apiToken, pluginVersion, status,
 *   mcpConnected, dr, da, organicTraffic, creditsPerPost, language, country,
 *   niche, createdAt, updatedAt
 */

import { initializeApp, cert, getApps } from 'firebase-admin/app';
import { getFirestore, FieldValue } from 'firebase-admin/firestore';

const WEBSITES_COLLECTION = 'websites';
const APPROVED_STATUS = 'approved';

/**
 * Lazily initializes the Firebase Admin app exactly once, even if this
 * module is imported from multiple places (server.js and stdio-server.js
 * both use it in the same process, or in tests).
 *
 * @returns {import('firebase-admin/firestore').Firestore}
 */
function getDb() {
	if (getApps().length === 0) {
		const projectId = process.env.FIREBASE_PROJECT_ID;
		const clientEmail = process.env.FIREBASE_CLIENT_EMAIL;
		// Env files typically store the private key with literal "\n" sequences
		// instead of real newlines; convert them back before passing to cert().
		const privateKey = (process.env.FIREBASE_PRIVATE_KEY || '').replace(/\\n/g, '\n');

		if (!projectId || !clientEmail || !privateKey) {
			throw new Error(
				'Missing Firebase credentials. Please set FIREBASE_PROJECT_ID, FIREBASE_CLIENT_EMAIL, and FIREBASE_PRIVATE_KEY.'
			);
		}

		initializeApp({
			credential: cert({ projectId, clientEmail, privateKey })
		});
	}

	return getFirestore();
}

/**
 * Strips every sensitive/internal field from a website document before it is
 * ever returned to an MCP client. This is the single choke point that
 * guarantees `apiToken` (and any Firebase-internal bookkeeping) can never
 * leak into a tool response.
 *
 * @param {FirebaseFirestore.DocumentSnapshot} doc
 * @returns {object}
 */
function sanitizeWebsite(doc) {
	const data = doc.data() || {};

	return {
		id: doc.id,
		websiteName: data.websiteName ?? null,
		websiteUrl: data.websiteUrl ?? null,
		status: data.status ?? null,
		mcpConnected: Boolean(data.mcpConnected),
		pluginVersion: data.pluginVersion ?? null,
		dr: data.dr ?? null,
		da: data.da ?? null,
		organicTraffic: data.organicTraffic ?? null,
		creditsPerPost: data.creditsPerPost ?? null,
		language: data.language ?? null,
		country: data.country ?? null,
		niche: data.niche ?? null
		// Deliberately omitted: apiToken, userId, createdAt, updatedAt, and any
		// other internal bookkeeping fields not needed by MCP clients.
	};
}

/**
 * Returns every website with status === "approved", sanitized (no apiToken).
 * Used by the `list_websites` tool.
 *
 * @returns {Promise<object[]>}
 */
export async function listApprovedWebsites() {
	const db = getDb();
	const snapshot = await db.collection(WEBSITES_COLLECTION).where('status', '==', APPROVED_STATUS).get();

	return snapshot.docs.map(sanitizeWebsite);
}

/**
 * Fetches a single website by id, sanitized (no apiToken). Returns null if
 * the website does not exist. Used by the `get_website` tool.
 *
 * @param {string} websiteId
 * @returns {Promise<object|null>}
 */
export async function getWebsiteSanitized(websiteId) {
	const db = getDb();
	const doc = await db.collection(WEBSITES_COLLECTION).doc(websiteId).get();

	if (!doc.exists) {
		return null;
	}

	return sanitizeWebsite(doc);
}

/**
 * Fetches the full, UNSANITIZED website document — including apiToken.
 *
 * This is intentionally separate from getWebsiteSanitized() and must only be
 * called from lib/tools.js immediately before making a WordPress API call.
 * The apiToken it returns must never be attached to any MCP tool response.
 *
 * @param {string} websiteId
 * @returns {Promise<{id: string, websiteUrl: string, apiToken: string, status: string, websiteName: string} | null>}
 */
export async function getWebsiteWithToken(websiteId) {
	const db = getDb();
	const doc = await db.collection(WEBSITES_COLLECTION).doc(websiteId).get();

	if (!doc.exists) {
		return null;
	}

	const data = doc.data() || {};

	return {
		id: doc.id,
		websiteName: data.websiteName ?? null,
		websiteUrl: data.websiteUrl ?? null,
		apiToken: data.apiToken ?? null,
		status: data.status ?? null
	};
}

/**
 * Returns true if the given website document is approved to receive
 * WordPress API calls (status check, post create/update/delete/list).
 *
 * @param {{status: string} | null} website
 * @returns {boolean}
 */
export function isApproved(website) {
	return Boolean(website) && website.status === APPROVED_STATUS;
}

/**
 * Updates bookkeeping fields on a website document (e.g. after a successful
 * connection check). Never used to touch apiToken.
 *
 * @param {string} websiteId
 * @param {object} fields Partial fields to merge, e.g. { mcpConnected: true, pluginVersion: '1.0.2' }
 * @returns {Promise<void>}
 */
export async function updateWebsiteMeta(websiteId, fields) {
	const db = getDb();

	await db
		.collection(WEBSITES_COLLECTION)
		.doc(websiteId)
		.set({ ...fields, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
}
