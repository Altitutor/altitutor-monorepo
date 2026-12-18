# Altitutor Tutor

Develop from the repository root with an owned Supabase database, Tutor Web API, and Expo server.

```sh
pnpm dev:isolated --apps tutor-app
pnpm dev:isolated status
```

Open the allocated Expo URL with Expo Go in a local simulator or emulator. Use a seeded tutor account from `supabase/seed/test/01z_auth_users.sql`. Stop the owned runtime with `pnpm dev:isolated stop` after testing. The Expo browser preview supports sign-in, Documentation, Resources, and Search. Use a simulator or emulator to check session history and authenticated writes.

For a native build, configure the Supabase URL and public key and the Tutor Web URL using `.env.example`. Remote push requires the Tutor app’s EAS project ID, APNs credentials for its iOS bundle, and FCM credentials and Google services file for its Android package. Set `EXPO_PUBLIC_TUTOR_EAS_PROJECT_ID` in the build environment. Tutor Android uses the checked-in Firebase client configuration at `google-services.json`. In the app, open **Menu → Notification settings** to enable alerts on the device. Use two physical devices or accounts to verify delivery, preference changes, tap routing, and deregistration on sign-out.

## GitHub Actions builds

In **Actions → Tutor app EAS → Run workflow**, choose `preview` or `production` and iOS, Android, or both. The workflow queues the build. Follow the EAS link in the job log for the build status and artifacts. Run production builds from `main` after verifying the release commit, production CI/CD, and Tutor backend deployment for [DEV-365](https://linear.app/altitutor/issue/DEV-365/release-the-native-tutor-app-for-ios-and-android).

- Set the GitHub Actions variable `EXPO_PUBLIC_TUTOR_EAS_PROJECT_ID` to the ID of `altitutor/tutor-app`. The workflow uses `EXPO_TOKEN` from the selected GitHub environment (`development` for preview, `production` for production).
- In the Tutor EAS project's `preview` and `production` environments, set the matching Supabase and Tutor Web values from `.env.example`, and the same Tutor project ID. GitHub and EAS both fingerprint the checked-in Android Firebase configuration. Set up the signing and push credentials for `com.altitutor.tutor` in EAS.
- Leave **submit** off for build-only runs. The production iOS submission targets App Store Connect app `6834382269`; configure its submission credentials in EAS. For Google Play, complete the first manual upload and configure the Play service account in EAS. The Android production profile targets a completed production release. Apple releases stay manual until unlisted distribution is approved.
