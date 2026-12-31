# Separate group access from purchases

An account can receive the same Models and hosted quota through a Subscription, a Pass or an administrator assignment. Bundling access rules into every price duplicates permissions and makes the Workbench infer what a payment granted.

Cloud resolves one Usage group for the account. An active manual assignment takes precedence, then a current commercial assignment, then the default group. Account exceptions can change specific allowances. Service controls and the disabled account check still apply. The Workbench displays the result and requests a purchase by Offer ID. Cloud verifies payments, preserves the purchased permissions for the covered period and authorizes every operation.

Each operator storage destination has a stable connection ID. Keep its member-facing kind as `hosted` and display its label. An account may have several writable connections and others with only retrieval and deletion available. The hosted quota is shared across them. A permission change never moves a Forest. This preserves [ADR 0010](0010-give-each-forest-one-workspace-location.md).

The [repository split](0009-deploy-clients-and-cloud-separately.md) remains in effect. [ADR 0012](0012-require-current-contracts.md) supersedes support for mixed client and service versions. Profiles expose the effective access decision, each connection exposes its write policy and checkout requires an Offer ID.
