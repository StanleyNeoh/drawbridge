# Deploy clients and Cloud separately

Drawbridge v1.0.0 shares the local Forest Store between the public browser and native clients. The private drawbridge-cloud repository owns accounts, billing, telemetry, the administrator console and the landing site. The drawbridge-legacy repository preserves the pre-alpha-1.0.0 Electron app.

This supersedes the checkout layout in ADR 0007 and same-origin deployment in ADR 0008. A single web server made browser sessions simple but tied the public build to operator code. The browser now uses credentialed Cloud requests from one configured Workbench origin. Administrator requests stay on the Cloud origin. The site reads only public projections. Personal Provider keys travel directly to the Provider. Only Drawbridge AI uses operator credentials, with account and Usage group checks on Cloud. [ADR 0011](0011-separate-group-access-from-purchases.md) replaces the former Subscription tier terminology.

Keep the original application identifiers, preview archive identifiers, database names and lock identities so existing installs retain their local work.
