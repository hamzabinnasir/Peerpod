const fs = require('node:fs');
const path = require('node:path');

function resolveGoogleServicesFile(existing) {
    const candidates = [
        process.env.GOOGLE_SERVICES_JSON,
        './google-services.json',
        './secrets/google-services.json',
        existing,
    ].filter(Boolean);
    return candidates.find((p) => fs.existsSync(path.resolve(__dirname, p)));
}

module.exports = ({ config }) => {
    const android = { ...config.android };
    const googleServicesFile = resolveGoogleServicesFile(android.googleServicesFile);
    if (googleServicesFile) android.googleServicesFile = googleServicesFile;
    else delete android.googleServicesFile;
    return { ...config, android };
};