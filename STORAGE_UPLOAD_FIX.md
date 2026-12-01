# Firebase Storage upload permissions

The web app stores new uploads under `users/{uid}/`, where Storage rules can
authorize the signed-in owner directly. Do not authorize `shops/{shopId}/`
uploads by looking up tenant ownership in Firestore: Storage rules can access
only the default Firestore database, while YoShop's tenant data is in the
named `yoshop` database.

Legacy shop-scoped objects continue to work through their Firebase download
tokens. New client uploads under `shops/` are restricted to the app
administrator; kiosk images are written server-side using the Admin SDK.

After changing `storage.rules` or the web app, deploy the relevant targets:

```bash
firebase deploy --only storage,hosting --project yoshop-b502f
```

Client image uploads must be non-empty image files no larger than 1 MB.
