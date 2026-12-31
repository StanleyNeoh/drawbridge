# Deploy clients and Cloud separately

Drawbridge shares the local Forest Store between the public browser and native clients. The private drawbridge-cloud repository owns accounts, billing, telemetry, the administrator console and the landing site.

This supersedes the checkout layout in ADR 0007 and same-origin deployment in ADR 0008. A single web server made browser sessions simple but tied the public build to operator code. The browser now uses credentialed Cloud requests from one configured Workbench origin. Administrator requests stay on the Cloud origin. The site reads only public projections. Personal Provider keys travel directly to the Provider. Only Drawbridge AI uses operator credentials, with account and Usage group checks on Cloud. [ADR 0011](0011-separate-group-access-from-purchases.md) defines access and purchases.

Build each repository independently. Coordinate deployment of contract changes across the Workbench, service, console and landing site under [ADR 0012](0012-require-current-contracts.md). The current client retains its own device library and exclusive Forest locks.
