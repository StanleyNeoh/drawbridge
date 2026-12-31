# Separate group access from purchases

An account can receive the same Models and hosted quota through a Subscription, a Pass or an administrator assignment. Treating every combination as a tier duplicates permissions and makes the Workbench infer what a payment granted.

Cloud resolves one Usage group for the account. An active manual assignment takes precedence, then a current commercial assignment, then the default group. Account exceptions can change specific allowances. Service controls and the disabled account check still apply. The Workbench displays the result and requests a purchase by Offer ID. Cloud verifies payments, preserves the purchased permissions for the covered period and authorizes every operation.

Each operator storage destination has a stable connection ID. Keep its member-facing kind as `hosted` and display its label. An account may have several writable connections and others with only retrieval and deletion available. The hosted quota is shared across them. A permission change never moves a Forest. This preserves [ADR 0010](0010-give-each-forest-one-workspace-location.md).

Keep releases independent under [ADR 0009](0009-deploy-clients-and-cloud-separately.md). The Workbench tolerates profiles without access details or individual write flags, and can still select a recurring offer by its former tier ID on an older service. New Cloud installations expose only unambiguous recurring offers to those clients. Fixed-duration purchases require a client that understands Passes.
