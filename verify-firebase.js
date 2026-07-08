/**
 * One-off sanity check for your Firebase Admin credentials.
 *
 * Run this once after setting up .env, before starting server.js or
 * stdio-server.js for real:
 *
 *   node verify-firebase.js
 *
 * It does NOT modify any data — it just authenticates and attempts a small
 * read against the "websites" collection, then reports clearly whether the
 * credentials work and how many approved websites it can see.
 */

import 'dotenv/config';
import { listApprovedWebsites } from './lib/firebase.js';

async function main() {
	console.log('Checking Firebase Admin credentials...');
	console.log(`  FIREBASE_PROJECT_ID: ${process.env.FIREBASE_PROJECT_ID || '(missing)'}`);
	console.log(`  FIREBASE_CLIENT_EMAIL: ${process.env.FIREBASE_CLIENT_EMAIL || '(missing)'}`);
	console.log(`  FIREBASE_PRIVATE_KEY: ${process.env.FIREBASE_PRIVATE_KEY ? '(set, ' + process.env.FIREBASE_PRIVATE_KEY.length + ' chars)' : '(missing)'}`);

	try {
		const websites = await listApprovedWebsites();
		console.log('\n✔ Successfully connected to Firestore.');
		console.log(`✔ Found ${websites.length} website(s) with status "approved".`);

		if (websites.length === 0) {
			console.log(
				'\nNote: this is expected if you have not created any documents in the "websites" collection yet, or none are marked status: "approved". See README.md section 1.2 for the schema.'
			);
		} else {
			console.log('\nApproved websites:');
			for (const site of websites) {
				console.log(`  - ${site.id}: ${site.websiteName} (${site.websiteUrl})`);
			}
		}

		process.exit(0);
	} catch (err) {
		console.error('\n✘ Failed to connect to Firebase/Firestore.');
		console.error(`  ${err.message}`);
		console.error('\nCommon causes: wrong project id, private key not copied exactly (including \\n sequences), or the service account lacking Firestore access.');
		process.exit(1);
	}
}

main();
