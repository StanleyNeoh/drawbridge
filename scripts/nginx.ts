import { webOrigins } from "../packages/cloud/src/origins";

const { appOrigin, cloudOrigin } = webOrigins(process.env);
// Replace only the reserved origins in HTML and Next page data. The validated
// values contain no quoting or substitution characters.
console.log(`sub_filter_types text/plain text/x-component;
sub_filter_once off;
sub_filter 'https://app.drawbridge.invalid' '${appOrigin}';
sub_filter 'https://cloud.drawbridge.invalid' '${cloudOrigin}';`);
