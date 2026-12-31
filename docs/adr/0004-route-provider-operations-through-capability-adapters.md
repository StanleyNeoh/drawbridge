# Route Provider operations through capability adapters

Providers differ in both protocol and feature support. Each Provider exposes adapters for the capabilities it supports and keeps wire protocol details in its implementation. The host routes requests to the active Provider through those contracts so switching, applicable account revision checks, and request lifetime are handled consistently across capabilities.

See the [Provider contracts](../../packages/engine/src/shared/provider.ts), [Provider host](../../packages/engine/src/host/services/provider/index.ts), and [Provider switch tests](../../packages/engine/scripts/tests/provider-switch.test.ts).
