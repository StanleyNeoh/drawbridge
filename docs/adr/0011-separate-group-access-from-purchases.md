# Separate group access from purchases

An account can receive the same Models and request limits through a Subscription, a Pass or an administrator assignment. Bundling access rules into every price duplicates permissions and makes the Workbench infer what a payment granted.

Cloud resolves one Usage group for the account. An active manual assignment takes precedence, then a current commercial assignment, then the default group. Account exceptions can change specific allowances. Service controls and the disabled account check still apply. The Workbench displays the result and requests a purchase by pricing plan ID. Cloud verifies payments, preserves the purchased permissions for the covered period and authorizes every operation.

[Local Forests and Git](0010-keep-forests-local-and-sync-with-git.md) work independently of any account or group.

The [repository split](0009-deploy-clients-and-cloud-separately.md) remains in effect. [ADR 0012](0012-require-current-contracts.md) requires matching client and service versions. Profiles expose effective access and checkout requires a pricing plan ID.
