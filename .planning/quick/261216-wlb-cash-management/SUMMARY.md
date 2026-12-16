---
status: complete
---
# Cash management and reusable employee links

Implemented daily cash reports, expected cash and count variance, explained withdrawals and loans, version-checked edits, audited pickup and reopening, and company/store permissions. Employee portals support repeated profile submissions and cash reporting for currently assigned stores. Monthly windows renew without changing the URL; replacement links revoke previous access. Existing unconsumed, unexpired invitations are converted without reviving invalid links.

Verification: 198 tests; typecheck; lint; production build; 12 populated page/theme/viewport checks at 1440px and 390px; browser workflows for employee cash editing, repeated profile saves, link reuse, pickup, and reopening. Final release checks rerun before commit. Test browser data stayed in the isolated test database. Workspace reset includes cash reports. Deployment uses the existing main-branch CI pipeline and exact-revision public health verification.

Limits: screenshot rows were not imported; loans are cash withdrawals and do not automatically alter payroll; links are shared using the existing employee-link copy flow. Expired or consumed old links require a new invitation.
