import test from "node:test";
import assert from "node:assert/strict";
import { getConfigErrors, labOrigin } from "../src/runtimeEnv.js";

const validLab = {
    clientId: "11111111-2222-3333-4444-555555555555",
    tenantId: "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee",
    tenantName: "passkeytest",
    customDomain: "",
    appOrigin: "",
    host: "auth.passkeytest.ciamlogin.com",
    port: "3000",
    proxyOrigin: "http://localhost:3001",
    useLocalProxy: true,
};

test("lab config accepts tenant and client IDs", () => {
    assert.deepEqual(getConfigErrors(validLab), []);
    assert.equal(labOrigin(validLab), "https://auth.passkeytest.ciamlogin.com:3000");
});

test("lab requires explicit mode and loopback proxy", () => {
    assert.ok(getConfigErrors({ ...validLab, useLocalProxy: undefined }).length);
    assert.ok(getConfigErrors({ ...validLab, proxyOrigin: "http://example.org:3001" }).length);
});

test("missing lab values fail clearly", () => {
    const errors = getConfigErrors({
        ...validLab,
        clientId: "",
        tenantId: "<your-tenant-id>",
        tenantName: "",
    });
    assert.equal(errors.length, 3);
    assert.match(errors.join("\n"), /VITE_CLIENT_ID/);
    assert.match(errors.join("\n"), /VITE_TENANT_ID/);
    assert.match(errors.join("\n"), /VITE_TENANT_NAME/);
});

test("production config requires a custom domain hostname", () => {
    const errors = getConfigErrors({
        ...validLab,
        useLocalProxy: false,
        customDomain: "",
        appOrigin: "https://auth.login.contoso.com",
    });
    assert.match(errors.join("\n"), /VITE_CUSTOM_DOMAIN/);
});

test("production config accepts custom domain and SPA origin", () => {
    const errors = getConfigErrors({
        ...validLab,
        useLocalProxy: false,
        customDomain: "login.contoso.com",
        appOrigin: "https://auth.login.contoso.com",
    });
    assert.deepEqual(errors, []);
});
