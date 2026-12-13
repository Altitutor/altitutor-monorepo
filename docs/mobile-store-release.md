# Mobile continuous delivery

The **Mobile release** workflow uses the exact completed **Supabase Deploy** run as evidence. It verifies the repository, branch tip, deployment result, and production smoke job before taking any release action. Student, Tutor, and UCAT use Expo EAS. Teaching iPad uses its existing signed Xcode workflow and owner approval.

| Source | Expo apps | Teaching iPad |
| --- | --- | --- |
| `develop` | Deliver affected apps to the `preview` channel. Publish a compatible OTA or produce a new installable internal build. | Start the protected QA release for the exact Teaching source, sign and upload after owner approval, and record Apple processing separately. |
| `main` | After production smoke, use the live store build inventory to choose OTA or a signed testing binary. An exact binary promotion is a separate approved job. | Start the protected production candidate. Owner approval, classroom smoke testing, App Review, and unlisted distribution remain in the Teaching release process. |

The source selector compares against the last successful mobile delivery for the same environment. Shared calendar changes select Student and Tutor, common Expo dependencies select all three Expo apps, and deployment or release tooling can select all four. Unknown release history selects all apps. Production also deploys Tutor Web when Teaching source changes so the signed app can check the exact Tutor API identity.

## Expo delivery and recovery

- All three Expo apps use Expo's fingerprint runtime policy. A candidate OTA must match the target channel, platform, native fingerprint and runtime. A production match also requires the exact binary version and build number to be observed in the live App Store version or Play production track. A finished EAS build alone cannot establish that distribution.
- Publish a production OTA at 10%. Observe checks startup on the exact update, compares cold launch p90 with recent launches on the same build, and holds for any fatal event or insufficient evidence. Require at least 30 distinct startup sessions after a 30-minute observation window and no regression beyond the larger of 25% or 500 ms. The hourly job checks a pending canary for the current production source, or for an earlier source with no intervening changes to that app. A conflicting rollout across an app change requires reconciliation in EAS. Use the EAS rollout controls to revert an unhealthy canary before retrying.
- A new production fingerprint produces a binary. Upload iOS to the configured internal TestFlight group and Android to Play internal testing. Store state and EAS submission history distinguish upload, processing and tester availability. A retry reads those states first and does not blindly duplicate an upload.
- Use **Mobile release → promote** with the successful production deployment run ID, app, platform, and exact EAS build ID. The protected `mobile-store-promotion` job rechecks the approval environment, source and binary before acting. iOS requires a prepared App Store version with complete metadata and submits the attached build for App Review with automatic release after approval and phased rollout for updates. Play uses the existing internal binary and stages at 10% for an existing production listing. The hourly job verifies the approved workflow and starts the health window when it first observes the exact binary published on Play. It uses exact-binary health from that point. First public releases, incompatible metadata, active conflicting releases and required agreements are owner actions.
- Action artifacts record the app, platform, source SHA, deployed run, runtime, exact build or update ID, and observed stage. A workflow success or accepted store upload does not establish that an App Store build has passed review. For recovery use **Mobile release → deliver** with the current deployment run ID. For Teaching use the matching protected run and reconcile the Apple upload before retrying an ambiguous result.

## Cutover

Keep the existing delivery path until the new workflow is present on the default branch. Create the main-only `mobile-preview` GitHub environment with the approved preview Expo token. The workflow executes from the default branch even for a verified `develop` deployment, so the existing develop-only database environment is kept separate. Set `MOBILE_RELEASE_V2=preview` to switch development delivery first. Verify a clean Tutor preview build and the first compatible OTA with a physical device or internal tester. Only then set `MOBILE_RELEASE_V2=true` to switch production and retire legacy production dispatches.

Before production cutover, the release owner configures:

- The existing Expo token and Tutor EAS project ID, plus reviewed Expo environments and channels. Bootstrap any missing production store listing through the supported store process.
- The approved internal TestFlight group in `MOBILE_{STUDENT,TUTOR,UCAT}_TESTFLIGHT_GROUP` and existing EAS Submit credentials for each platform. Use separate store credentials in the candidate and promotion environments with only the app access each job needs.
- Store API secrets `MOBILE_<APP>_ASC_KEY_ID`, `MOBILE_<APP>_ASC_ISSUER_ID`, `MOBILE_<APP>_ASC_PRIVATE_KEY`, and `MOBILE_<APP>_PLAY_SERVICE_ACCOUNT` for the applicable platform. Provision them through the protected credential mechanism. The production candidate stage reads distribution and processing evidence. Store promotion uses the corresponding secrets in `mobile-store-promotion` and its own Expo token.
- A main-only `mobile-store-promotion` GitHub environment with a required reviewer and no administrator bypass. For automated Play expansion, provision the main-only `mobile-play-rollout` environment with Expo read access and the app-scoped Play rollout secrets. Teaching retains its separate `teaching-release` policy. Expo Observe health evidence must be visible for the first compatible release before automatic expansion can occur.

A development merge adds the workflow code. Activation, signing, build uploads and live verification require the corresponding release configuration and store evidence.
