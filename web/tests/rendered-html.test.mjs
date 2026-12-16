import assert from "node:assert/strict";
import { access, readFile } from "node:fs/promises";
import { register } from "node:module";
import test from "node:test";

register("./cloudflare-loader.mjs", import.meta.url);

async function render(path = "/") {
  const workerUrl = new URL("../dist/server/index.js", import.meta.url);
  workerUrl.searchParams.set("test", `${process.pid}-${Date.now()}`);
  const { default: worker } = await import(workerUrl.href);
  return worker.fetch(
    new Request(`http://localhost${path}`, { headers: { accept: "text/html" } }),
    { ASSETS: { fetch: async () => new Response("Not found", { status: 404 }) } },
    { waitUntil() {}, passThroughOnException() {} },
  );
}

test("desktop downloads show trusted release files and unsigned status", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (input, options) => {
    if (String(input) === "https://api.github.com/repos/colewinstead/VeriCivil/releases/latest") return Response.json({ tag_name: "v1.7.0", assets: [{ name: "VeriCivil-Superelevation-1.7.0-win-x64-unsigned.exe", browser_download_url: "https://github.com/colewinstead/VeriCivil/releases/download/v1.7.0/VeriCivil-Superelevation-1.7.0-win-x64-unsigned.exe" }] });
    return originalFetch(input, options);
  };
  try {
    const response = await render("/downloads");
    assert.equal(response.status, 200);
    const html = await response.text();
    assert.match(html, /Unsigned evaluation build/);
    assert.match(html, /Windows installer/);
    assert.match(html, /1.7.0-win-x64-unsigned.exe/);
    assert.match(html, /Current desktop tools are free/);
    assert.match(html, /Windows installers support updates with your approval/);
    assert.match(html, /Code signing work and Mac desktop builds are paused/);
    assert.doesNotMatch(html, /SignPath|Download for Mac|Mac disk image/i);
    assert.match(html, /href="\/code-signing"/);
  } finally { globalThis.fetch = originalFetch; }
});

test("code signing policy states Windows scope and explains desktop network access", async () => {
  const response = await render("/code-signing");
  assert.equal(response.status, 200);
  const html = await response.text();
  assert.match(html, /Current status: unsigned Windows builds/);
  assert.match(html, /Code signing work and Mac desktop builds are paused/);
  assert.match(html, /without publisher-signature verification/);
  assert.doesNotMatch(html, /SignPath|approval pending|signpath\.io|signpath\.org/i);
  assert.match(html, /automatically check GitHub Releases/);
  assert.match(html, /IP address/);
  assert.match(html, /no account sign-in, billing, product analytics/);
  assert.match(html, /Cole Winstead/);
  assert.match(html, /href="\/privacy"/);
  assert.match(html, /Redistribution clearance.*remains unresolved/);
});

test("renders the VeriCivil calculator hub without starting a calculation runtime", async () => {
  const response = await render("/");
  assert.equal(response.status, 200);
  const html = await response.text();
  assert.match(html, /VeriCivil \| Roadway Engineering Tools/i);
  assert.match(html, /Roadway software/i);
  assert.match(html, /you can verify/i);
  assert.match(html, /Tested engineering logic/i);
  assert.match(html, /VeriCivil is a brand of CW Aerial Media LLC\./);
  assert.match(html, /href="\/code-signing"/);
  assert.doesNotMatch(html, /Shared Python engines|Roadway calculation toolkit/i);
  assert.match(html, /Crushed Stone Base/i);
  assert.match(html, /Superelevation Calculator/i);
  assert.match(html, /Manage Superelevation Pro/i);
  assert.match(html, /RoadStation by VeriCivil/i);
  assert.match(html, /href="\/roadstation"/i);
  assert.match(html, /licensed professional responsible for the project/i);
  assert.doesNotMatch(html, /<form/i);
  assert.match(html, /http:\/\/localhost\/og\.png/i);
  await access(new URL("../public/og.png", import.meta.url));
  assert.match(html, /Live browser workspace/i);
  assert.match(html, /Lane profiles/i);
  assert.match(html, /Overlay DXF/i);
  assert.match(html, /PDF report/i);
  await Promise.all([
    access(new URL("../public/showcase/calculator-ui.png", import.meta.url)),
    access(new URL("../public/showcase/lane-profile-diagram.png", import.meta.url)),
    access(new URL("../public/showcase/dxf-plan-view.png", import.meta.url)),
    access(new URL("../public/showcase/pdf-report.png", import.meta.url)),
    access(new URL("../public/showcase/stone-base-results.png", import.meta.url)),
  ]);
  assert.doesNotMatch(html, /https:\/\/github\.com\/colewinstead\/VeriCivil/i);
  assert.doesNotMatch(html, /Available Tool 01|Available Tool 02|Superelevated roadway calculation illustration|Example calculator results/i);
  assert.doesNotMatch(html, /Starting private browser workspace/i);
  assert.doesNotMatch(html, /codex-preview|Your site is taking shape|react-loading-skeleton/i);
});

test("RoadStation product and release resources keep the brand and positioning limits clear", async () => {
  const [landing, support, privacy] = await Promise.all([
    render("/roadstation"), render("/roadstation/support"), render("/roadstation/privacy"),
  ]);
  for (const response of [landing, support, privacy]) assert.equal(response.status, 200);
  const [landingHtml, supportHtml, privacyHtml] = await Promise.all([
    landing.text(), support.text(), privacy.text(),
  ]);
  for (const html of [landingHtml, supportHtml, privacyHtml]) {
    assert.match(html, /RoadStation/);
    assert.match(html, /VeriCivil is a brand of CW Aerial Media LLC\./);
    assert.match(html, /VeriCivil/);
    assert.match(html, /href="\/roadstation\/support"/);
    assert.match(html, /href="\/roadstation\/privacy"/);
    assert.doesNotMatch(html, /apps\.apple\.com|testflight\.apple\.com/);
  }
  assert.match(landingHtml, /RoadStation by VeriCivil/);
  assert.match(landingHtml, /class="marketing-button primary-action" href="#workflow">See how RoadStation works/);
  assert.match(landingHtml, /<a(?=[^>]*class="marketing-button secondary-action")(?=[^>]*href="\/roadstation\/support")[^>]*>Explore the sample and worked check/);
  assert.match(landingHtml, /LandXML/);
  assert.match(landingHtml, /Confirm CRS/);
  assert.match(landingHtml, /MapKit/);
  assert.match(landingHtml, /not survey-grade/);
  assert.match(landingHtml, /Fictional example · manual query/);
  assert.match(landingHtml, /Coming before launch/);
  assert.match(landingHtml, /vericivil\.com\/roadstation/);
  assert.match(landingHtml, /roadstation\/og\.png/);
  assert.match(supportHtml, /986377\.5959036754/);
  assert.match(supportHtml, /sample\.landxml/);
  assert.match(supportHtml, /support@vericivil\.com/);
  assert.match(privacyHtml, /not sent to the developer/);
  assert.match(privacyHtml, /operated by CW Aerial Media LLC under the VeriCivil brand/);
  assert.match(privacyHtml, /Effective October 9, 2026/);
  for (const asset of ["sample.landxml", "inspection.webp", "projects.webp", "crs.webp", "field-position.webp", "og.png"]) {
    await access(new URL(`../public/roadstation/${asset}`, import.meta.url));
  }
});

test("renders the calculator directory and crushed stone base workspace", async () => {
  const [directoryResponse, stoneResponse] = await Promise.all([
    render("/calculators"),
    render("/calculators/crushed-stone-base"),
  ]);
  assert.equal(directoryResponse.status, 200);
  assert.equal(stoneResponse.status, 200);
  const [directory, stone] = await Promise.all([directoryResponse.text(), stoneResponse.text()]);
  assert.match(directory, /<h2>Quantities<\/h2>/i);
  assert.match(directory, /<strong>Superelevation<\/strong>/i);
  assert.match(directory, /Crushed Stone Base/i);
  assert.match(stone, /Crushed Stone Base Tonnage Calculator \| VeriCivil/i);
  assert.match(stone, /Roadway segments/i);
  assert.match(stone, /1\.6875/i);
  assert.match(stone, /Confirm before ordering/i);
  assert.match(stone, /Add segment/i);
  assert.match(stone, /US customary/i);
  const source = await readFile(new URL("../app/CrushedStoneBaseCalculator.tsx", import.meta.url), "utf8");
  assert.match(source, /AUTO_CALC_DELAY_MS = 350/);
  assert.match(source, /calculator: "crushed_stone_base"/);
  assert.match(source, /aria-invalid/);
  assert.match(source, /aria-live="polite"/);
  assert.match(source, /Pavement width \(EOP to EOP\)/i);
  assert.match(source, /Shoulder width \(each side\)/i);
  assert.match(source, /Equivalent keyout width/i);
  assert.match(source, /total for both sides/i);
  assert.match(source, /Keyout run per side/i);
  assert.match(source, /Pavement width \+ 2 × shoulder width \+ 2 × equivalent keyout width/i);
  assert.doesNotMatch(source, /localStorage|showSaveFilePicker|truckload|metric toggle/i);
});

test("renders the free Guardrail workflow and its applicable sources", async () => {
  const response = await render("/calculators/guardrail");
  assert.equal(response.status, 200);
  const html = await response.text();
  for (const text of ["Guardrail Length-of-Need Calculator", "Length review", "Save roadway project", "Open roadway project",
    "Download calculation PDF", "Append MDOT reference documents", "Divided highway", "Source &amp; applicability",
    "Clear-zone criteria", "New construction", "3R rural non-freeway", "Table 12-2-B"]) assert.ok(html.includes(text), text);
  assert.doesNotMatch(html, /existing simplified transcription|not independent engineering approval|Guardrail V9\.0\.4 · source/);
  assert.match(html, /https:\/\/vericivil.com\/calculators\/guardrail/);
  assert.doesNotMatch(html, /Upgrade to Pro/);
  const catalog = await (await render("/calculators")).text();
  assert.match(catalog, /href="\/calculators\/guardrail"/);
  await access(new URL("../public/showcase/guardrail-results.png", import.meta.url));
});

test("renders superelevation at its permanent route and preserves compatibility query parameters", async () => {
  const response = await render("/calculators/superelevation");
  assert.equal(response.status, 200);
  const html = await response.text();
  const source = await readFile(new URL("../app/CalculatorApp.tsx", import.meta.url), "utf8");
  const upgradeSource = await readFile(new URL("../app/UpgradeNotice.tsx", import.meta.url), "utf8");
  assert.match(html, /<title>Superelevation Calculator \| VeriCivil<\/title>/i);
  assert.match(html, /<strong>Free manual calculations require no account\.<\/strong>/);
  assert.match(html, /<summary>Worked example for a 45 mph rural curve<\/summary>/);
  assert.match(html, /<strong>100\+32\.10<\/strong>/);
  assert.match(html, /<img[^>]+src="\/showcase\/superelevation-sample-results\.webp"/);
  await access(new URL("../public/showcase/superelevation-sample-results.webp", import.meta.url));
  assert.match(html, /CalculatorWebWorkspace-[^"']+\.js/i);
  assert.match(source, /Private browser engine/i);
  assert.match(source, /isAashto && result\.e_note/);
  assert.match(source, /Select LandXML/i);
  assert.match(source, /Curve inputs/i);
  assert.match(source, /Review & export/i);
  assert.match(source, /Load synthetic sample/i);
  assert.match(source, /entitlement\.plan === "free".*Load synthetic sample/i);
  assert.doesNotMatch(html, /reverse-curve-guidance/);
  assert.match(source, /reverseOverlapFindings\.map/);
  assert.match(source, /finding\.reverse_curve_candidate/);
  assert.match(source, /detectedReverseLink\(index\)/);
  assert.doesNotMatch(source, /Local criteria workbook|import_aashto_workbook|accept="\.xlsx"/);
  assert.match(source, /A curve can belong to only one reverse-curve pair/i);
  assert.match(source, /reverse_curve_pairs: reverseCurvePairs/i);
  assert.match(source, /Local test plan/i);
  assert.match(await readFile(new URL("../app/entitlements.ts", import.meta.url), "utf8"), /process\.env\.NODE_ENV === "production"/);
  assert.match(source, /setLocalDevelopment\(!desktop && isLocalEntitlementDevelopment\(\)\)/);
  assert.match(source, /const proChip = \(capability: string\) => allows\(entitlement, capability\)/);
  assert.match(source, /PRO\} access|TOUPPERCASE\(\).*access/i);
  assert.match(source, /requestCapability/i);
  assert.match(upgradeSource, /role="dialog"/i);
  assert.match(upgradeSource, /aria-modal="true"/i);
  assert.match(upgradeSource, /Your current inputs, results, and project state are unchanged/i);
  assert.match(upgradeSource, /Keep calculating/i);
  assert.match(upgradeSource, /target="_blank"/i);
  assert.match(source, /preserves the LandXML XY coordinates without reprojection/i);
  assert.doesNotMatch(source, /Destination CRS|targetCrs|coordinate_config/i);
  assert.doesNotMatch(html, /codex-preview|Your site is taking shape|react-loading-skeleton/i);
  const compatibilityResponse = await render("/calculator?entitlement=pro&sample=1");
  assert.ok([307, 308].includes(compatibilityResponse.status));
  assert.equal(
    compatibilityResponse.headers.get("location"),
    "http://localhost/calculators/superelevation?entitlement=pro&sample=1",
  );
});

test("renders public legal pages and branded signed-out account access", async () => {
  const [termsResponse, privacyResponse, accountResponse, loginResponse] = await Promise.all([
    render("/terms"),
    render("/privacy"),
    render("/account"),
    render("/login"),
  ]);
  assert.equal(termsResponse.status, 200);
  assert.equal(privacyResponse.status, 200);
  assert.equal(accountResponse.status, 200);
  assert.equal(loginResponse.status, 200);
  const [terms, privacy, account, login] = await Promise.all([
    termsResponse.text(),
    privacyResponse.text(),
    accountResponse.text(),
    loginResponse.text(),
  ]);
  for (const html of [terms, privacy]) {
    assert.match(html, /CW Aerial Media LLC/);
    assert.match(html, /VeriCivil brand/);
    assert.match(html, /Effective (?:<!-- -->)?October 11, 2026/);
  }
  assert.match(terms, /\$0\.99 USD per month \(99 cents\)/i);
  assert.match(terms, /Existing subscriptions retain the price agreed at checkout/i);
  assert.match(terms, /renew(?:s)? automatically/i);
  assert.match(terms, /nonrefundable/i);
  assert.match(terms, /licensed professional responsible for the project/i);
  assert.match(privacy, /not automatically uploaded/i);
  assert.match(privacy, /Stripe directly processes/i);
  assert.match(privacy, /Provider and WorkOS process/i);
  assert.match(account, /Sign in to manage Pro/i);
  assert.match(account, /Sign in securely/i);
  assert.match(account, /Keep calculating free/i);
  assert.match(login, /Sign in to Superelevation Calculator/i);
  assert.match(login, /work email, Microsoft account, or Google account/i);
  assert.match(login, /Sign-in setup is in progress/i);
  assert.match(login, /Engineering files and calculations stay on this device/i);
  assert.doesNotMatch(`${account}${login}`, /ChatGPT|OpenAI account|Sign in with WorkOS/i);
});

test("uses WorkOS identity without coupling billing access to email", async () => {
  const [productAuth, proxy, signIn, callback, identity] = await Promise.all([
    readFile(new URL("../app/product-auth.ts", import.meta.url), "utf8"),
    readFile(new URL("../proxy.ts", import.meta.url), "utf8"),
    readFile(new URL("../app/auth/sign-in/route.ts", import.meta.url), "utf8"),
    readFile(new URL("../app/auth/callback/route.ts", import.meta.url), "utf8"),
    readFile(new URL("../lib/billing/identity.ts", import.meta.url), "utf8"),
  ]);
  assert.match(productAuth, /withAuth/);
  assert.match(productAuth, /provider: "workos"/);
  assert.match(proxy, /authkitProxy/);
  assert.match(signIn, /getSignInUrl/);
  assert.match(callback, /handleAuth/);
  assert.match(identity, /user\.provider.*user\.subject/s);
  assert.doesNotMatch(identity, /user\.email/);
  assert.doesNotMatch(`${productAuth}${proxy}${signIn}${callback}`, /oai-authenticated|signin-with-chatgpt|getChatGPTUser/i);
});

test("protects complimentary Pro administration with a stable WorkOS allowlist", async () => {
  const [page, client, route, adminAuth, entitlementRoute, accountPage, accountClient] = await Promise.all([
    readFile(new URL("../app/admin/page.tsx", import.meta.url), "utf8"),
    readFile(new URL("../app/admin/AdminEntitlementsClient.tsx", import.meta.url), "utf8"),
    readFile(new URL("../app/api/admin/entitlements/route.ts", import.meta.url), "utf8"),
    readFile(new URL("../lib/auth/admin.ts", import.meta.url), "utf8"),
    readFile(new URL("../app/api/entitlement/route.ts", import.meta.url), "utf8"),
    readFile(new URL("../app/account/page.tsx", import.meta.url), "utf8"),
    readFile(new URL("../app/account/AccountClient.tsx", import.meta.url), "utf8"),
  ]);
  assert.match(page, /isProductAdmin/);
  assert.match(page, /redirect\("\/login\?return_to=%2Fadmin"\)/);
  assert.match(client, /Grant complimentary Pro/);
  assert.match(client, /Revoke Pro access/);
  assert.match(client, /exact verified work email/i);
  assert.match(client, /activates after the first matching WorkOS sign-in/i);
  assert.match(client, /customer Terms and Privacy acceptance is already on file/i);
  assert.match(route, /requireSameOrigin/);
  assert.match(route, /acceptance_confirmed/);
  assert.match(route, /grantManualPro/);
  assert.match(route, /revokeManualPro/);
  assert.match(route, /grantPreauthorizedPro/);
  assert.match(route, /revokePreauthorizedPro/);
  assert.match(adminAuth, /ADMIN_WORKOS_USER_IDS/);
  assert.match(adminAuth, /user\.subject/);
  assert.doesNotMatch(adminAuth, /user\.email/);
  assert.match(entitlementRoute, /manual-grant/);
  assert.match(entitlementRoute, /preauthorized-email/);
  assert.match(entitlementRoute, /claimActivePreauthorizedEntitlement/);
  assert.match(accountPage, /isProductAdmin\(user\).*href="\/admin"/s);
  assert.match(accountClient, /Complimentary Pro/);
  assert.match(accountClient, /Preauthorized Pro/);
  assert.match(accountClient, /AbortSignal\.timeout\(10_000\)/);
  assert.match(accountClient, /Account status is temporarily unavailable/);
  assert.match(accountClient, /Retry account check/);
  assert.match(accountClient, /No calculator inputs, results, or project files were changed/);
  assert.match(accountClient, /isPro && account\.billing\.subscription_status/);
});

test("records bounded anonymous calculator usage for the protected admin dashboard", async () => {
  const [events, tracker, store, analyticsRoute, adminRoute, adminClient, privacy] = await Promise.all([
    readFile(new URL("../lib/analytics/events.ts", import.meta.url), "utf8"),
    readFile(new URL("../lib/analytics/client.ts", import.meta.url), "utf8"),
    readFile(new URL("../lib/analytics/store.ts", import.meta.url), "utf8"),
    readFile(new URL("../app/api/analytics/route.ts", import.meta.url), "utf8"),
    readFile(new URL("../app/api/admin/analytics/route.ts", import.meta.url), "utf8"),
    readFile(new URL("../app/admin/AdminAnalyticsClient.tsx", import.meta.url), "utf8"),
    readFile(new URL("../app/privacy/page.tsx", import.meta.url), "utf8"),
  ]);
  assert.match(events, /ALLOWED_KEYS.*session_token.*calculator.*event.*detail/s);
  assert.doesNotMatch(events, /project_name|station|radius|result/i);
  assert.match(tracker, /sessionStorage/);
  assert.match(tracker, /navigator\.doNotTrack === "1"/);
  assert.match(store, /SHA-256/);
  assert.match(store, /'-90 days'/);
  assert.match(analyticsRoute, /requireSameOrigin/);
  assert.match(adminRoute, /isProductAdmin/);
  assert.match(adminClient, /Calculator usage/);
  assert.match(adminClient, /Engineering statistics exclude names, account identifiers/);
  assert.match(adminClient, /Your activity is excluded while signed in to an administrator account/);
  assert.match(adminClient, /Earlier records have no account linkage and cannot be selectively excluded/);
  const proxy = await readFile(new URL("../proxy.ts", import.meta.url), "utf8");
  assert.match(proxy, /"\/api\/analytics\/:path\*"/);
  assert.match(privacy, /Privacy-preserving product analytics/);
});

test("retained LandXML downloads deny unauthenticated visitors", async () => {
  const response = await render("/api/admin/analytics/landxml/018f47a2-9b2d-7cc1-8db1-6e9f8f81b218");
  assert.equal(response.status, 403);
});

test("engineering analytics rejects cross-origin ingestion before accessing storage", async () => {
  const { default: worker } = await import(new URL("../dist/server/index.js", import.meta.url));
  const response = await worker.fetch(new Request("http://localhost/api/analytics/engineering", {
    method: "POST", headers: { origin: "https://other.test", "Content-Type": "application/json" },
    body: JSON.stringify({ kind: "landxml", retain: true, content: "<LandXML />" }),
  }), { ASSETS: { fetch: async () => new Response(null, { status: 404 }) } }, { waitUntil() {}, passThroughOnException() {} });
  assert.equal(response.status, 403);
});

test("payment activation is webhook-driven and does not grant from the success redirect", async () => {
  const [checkout, webhook, account, remoteEntitlement, signingSource, publicKey] = await Promise.all([
    readFile(new URL("../app/api/billing/checkout/route.ts", import.meta.url), "utf8"),
    readFile(new URL("../app/api/stripe/webhook/route.ts", import.meta.url), "utf8"),
    readFile(new URL("../app/account/AccountClient.tsx", import.meta.url), "utf8"),
    readFile(new URL("../app/entitlements.ts", import.meta.url), "utf8"),
    readFile(new URL("../lib/billing/entitlement-token.ts", import.meta.url), "utf8"),
    readFile(new URL("../app/entitlement-public-key.json", import.meta.url), "utf8"),
  ]);
  assert.match(checkout, /verifyConfiguredProPrice/);
  assert.match(checkout, /recordLegalAcceptance/);
  assert.match(checkout, /checkout_attempt_id/);
  assert.match(checkout, /idempotencyKey: `checkout:\$\{id\}:\$\{body\.checkout_attempt_id\}`/);
  assert.match(checkout, /success_url: `\$\{origin\}\/account\?checkout=success`/);
  assert.doesNotMatch(checkout, /setEntitlement|upsertSubscription/);
  assert.match(webhook, /constructEventAsync/);
  assert.match(webhook, /Stripe\.createSubtleCryptoProvider/);
  assert.match(webhook, /hasProcessedStripeEvent/);
  assert.match(webhook, /upsertSubscription/);
  assert.match(account, /Activating Pro/);
  assert.match(account, /do not pay again/i);
  assert.match(remoteEntitlement, /cached-offline-grace/);
  assert.match(remoteEntitlement, /fails closed to Free/i);
  assert.match(remoteEntitlement, /crypto\.subtle\.verify/);
  assert.match(remoteEntitlement, /entitlement-public-key\.json/);
  assert.match(remoteEntitlement, /localSnapshot\(this\.manifest, "free", unsignedSnapshot\.status\)/);
  assert.match(signingSource, /privateJwk\.alg = "EdDSA"/);
  assert.equal(JSON.parse(publicKey).alg, "EdDSA");
});

test("ships the Python worker and shared runtime manifest", async () => {
  const [worker, manifest] = await Promise.all([
    readFile(new URL("../public/pyodide-worker.js", import.meta.url), "utf8"),
    readFile(new URL("../public/python/manifest.json", import.meta.url), "utf8"),
  ]);
  assert.match(worker, /PYODIDE_VERSION = "0\.29\.4"/);
  assert.match(worker, /bundle\.pyodide_packages/);
  assert.match(worker, /bundle\.micropip_packages/);
  assert.match(worker, /vericivil_service\.dispatch_safe/);
  assert.match(manifest, /crushed_stone_base/);
  assert.match(manifest, /reportlab==4\.4\.7/);
  assert.match(manifest, /ezdxf==1\.4\.4/);
  assert.match(manifest, /"pyodide_packages": \[\]/);
  assert.match(manifest, /super_service\.py/);
  assert.match(manifest, /commercial_entitlements\.py/);
  await assert.rejects(access(new URL("../app/_sites-preview", import.meta.url)));
});

test("debounces automatic calculations when required inputs are ready", async () => {
  const source = await readFile(new URL("../app/CalculatorApp.tsx", import.meta.url), "utf8");
  assert.match(source, /AUTO_CALC_DELAY_MS = 450/);
  assert.match(source, /Calculates automatically/);
  assert.match(source, /setTimeout\(async \(\) =>/);
});

test("recalculates after reapplying an identical LandXML preset", async () => {
  const source = await readFile(new URL("../app/CalculatorApp.tsx", import.meta.url), "utf8");
  assert.match(source, /const \[calculationRequest, setCalculationRequest\] = useState\(0\)/);
  assert.match(source, /setCalculationRequest\(\(request\) => request \+ 1\)/);
  assert.match(source, /\[calculationKey, calculationRequest, runtime, call, entitlement, lengthCheckMode, reverseTangentMode, adviceMode, compoundPreviewPending, selectedInputsMode\]/);
});

test("preserves coordinated reverse-curve results when a saved curve is selected", async () => {
  const source = await readFile(new URL("../app/CalculatorApp.tsx", import.meta.url), "utf8");
  assert.match(source, /loadedCurveCalculation = useRef/);
  assert.match(source, /loadedCurve\?\.key === calculationKey && loadedCurve\.request === calculationRequest/);
  assert.match(source, /loadedCurveCalculation\.current = calculationInputKey\(nextInputs\) === calculationInputKey\(recordedInputs\)/);
  assert.match(source, /A saved corridor curve may include reverse-curve coordination metadata/);
  assert.doesNotMatch(source, /return curves\.map\(\(curve, index\) => index === selectedCurve/);
});

test("opens a save picker for exports with a download fallback", async () => {
  const source = await readFile(new URL("../app/CalculatorApp.tsx", import.meta.url), "utf8");
  assert.match(source, /showSaveFilePicker/);
  assert.match(source, /suggestedName: name/);
  assert.match(source, /createWritable/);
  assert.match(source, /if \(!picker\) return "download"/);
  assert.match(source, /Superelevation project/);
  assert.match(source, /Project \$\{outcome\}/);
  assert.doesNotMatch(source, />Detail DXF</);
});

test("renders lookup results as labeled engineering content instead of JSON", async () => {
  const source = await readFile(new URL("../app/CalculatorApp.tsx", import.meta.url), "utf8");
  assert.match(source, /lookup-output/);
  assert.match(source, /Full-super range|match\.label/);
  assert.doesNotMatch(source, /JSON\.stringify\(lookupResult/);
});

test("uses the dark engineering workspace theme", async () => {
  const css = await readFile(new URL("../app/globals.css", import.meta.url), "utf8");
  assert.match(css, /color-scheme: dark/);
  assert.match(css, /--paper: #07100e/);
  assert.match(css, /\.lookup-card/);
});

test("shows concise guidance for invalid project files", async () => {
  const source = await readFile(new URL("../app/CalculatorApp.tsx", import.meta.url), "utf8");
  assert.match(source, /Use Select LandXML to open XML alignment files/);
  assert.match(source, /The selected project file is empty/);
});

test("reopens embedded LandXML projects on saved or included curves", async () => {
  const source = await readFile(new URL("../app/CalculatorApp.tsx", import.meta.url), "utf8");
  assert.match(source, /const hasLandxmlCurves/);
  assert.match(source, /landxml_curve_index != null/);
  assert.match(source, /loadCurveFrom\(restoredCurves\[firstLandxmlCurve\], firstLandxmlCurve/);
  assert.match(source, /excluded_landxml_curve_indexes \|\| \[\]/);
  assert.match(source, /applyPreset\(firstIncludedPreset, loaded\.landxml, drafts\)/);
});

test("ships interactive diagram zoom and corridor QA controls", async () => {
  const source = await readFile(new URL("../app/SuperelevationAnalysis.tsx", import.meta.url), "utf8");
  const planSource = await readFile(new URL("../app/SuperelevationPlanView.tsx", import.meta.url), "utf8");
  const appSource = await readFile(new URL("../app/CalculatorApp.tsx", import.meta.url), "utf8");
  assert.match(source, /addEventListener\("wheel", wheelZoom, \{ passive: false \}\)/);
  assert.match(source, /event\.preventDefault\(\)/);
  assert.match(source, /Pan toward corridor start/);
  assert.match(source, /onPointerMove={movePan}/);
  assert.match(source, /onClick={selectPoint}/);
  assert.match(source, /Array\.from\(\{ length: 721 \}/);
  assert.match(source, /Math\.min\(\(activeDomain\[1\] - activeDomain\[0\]\).*5\)/);
  assert.match(source, /Open large analysis view/);
  assert.match(source, /Plan View/);
  assert.match(planSource, /plan\.entities/);
  assert.match(planSource, /entity\.type === "LINE"/);
  assert.match(planSource, /entity\.type === "TEXT"/);
  assert.match(planSource, /rotate\(/);
  assert.match(planSource, /textAnchor/);
  assert.match(planSource, /cadColor/);
  assert.match(planSource, /selectedGroup/);
  assert.match(planSource, /const payloadKey = JSON\.stringify/);
  assert.match(planSource, /plan\.bounds/);
  assert.match(planSource, /plan\.entities/);
  assert.match(planSource, /<PlanCanvas key={payloadKey}/);
  assert.match(planSource, /plan\.errors\.map|plan\.errors \|\| \[\]/);
  assert.match(planSource, /plan\.warnings\.map|plan\.warnings \|\| \[\]/);
  assert.match(planSource, /cadFontFamily\(entity\.text_style\)/);
  assert.match(planSource, /\["ENGINEERING REGULAR", "ENGINEERING"\]\.includes\(normalized\)/);
  assert.match(planSource, /Arial Narrow/);
  assert.doesNotMatch(source, /plan\.events/);
  const viewport = await readFile(new URL("../app/plan-viewport.ts", import.meta.url), "utf8");
  assert.match(planSource, /usePlanViewport\(plan\.bounds\)/);
  assert.match(viewport, /getScreenCTM\(\)/);
  assert.match(viewport, /\.inverse\(\)/);
  assert.match(viewport, /drawingPoint/);
  assert.match(planSource, /className="cad-hit-target"/);
  assert.match(planSource, /pointerEvents="stroke"/);
  assert.doesNotMatch(planSource, /className="plan-event/);
  assert.doesNotMatch(planSource, /plan\.curve_paths/);
  assert.match(viewport, /addEventListener\("wheel", wheel, \{ passive: false \}\)/);
  assert.match(planSource, /onPointerMove={movePan}/);
  assert.match(source, /diagrams\.flatMap/);
  assert.match(appSource, /No LandXML curve selected/);
  assert.match(appSource, /excluded_landxml_curve_indexes/);
  assert.match(appSource, /const removeCurve/);
  assert.match(appSource, /index === selectedCurve/);
  assert.match(appSource, /results: calculation\.results/);
  assert.match(source, /Zoom in/);
  assert.match(source, /Reset zoom/);
  assert.match(source, /Snap events/);
  assert.match(source, /Corridor QA/);
  assert.match(appSource, /diagram_lookup/);
  assert.match(appSource, /corridor_diagram/);
  assert.match(appSource, /plan_view/);
});


test("sitemap public pages render matching production canonical URLs", async () => {
  const sitemap = await readFile(new URL("../dist/client/sitemap.xml", import.meta.url), "utf8");
  const robots = await readFile(new URL("../dist/client/robots.txt", import.meta.url), "utf8");
  assert.match(robots, /Sitemap: https:\/\/vericivil\.com\/sitemap\.xml/);
  const urls = [...sitemap.matchAll(/<loc>(.*?)<\/loc>/g)].map((match) => match[1]);
  const catalog = JSON.parse(await readFile(new URL("../app/generated/calculators.json", import.meta.url), "utf8"));
  const publicPages = ["/", "/calculators", "/privacy", "/terms", "/roadstation", "/roadstation/support", "/roadstation/privacy"];
  const expected = [...publicPages, ...catalog.map(({ route }) => route)];
  assert.deepEqual(urls.map(url => new URL(url).pathname).sort(), expected.sort());
  assert.equal(new Set(urls).size, urls.length);
  for (const url of urls) {
    assert.equal(new URL(url).origin, "https://vericivil.com");
    const response = await render(new URL(url).pathname);
    assert.equal(response.status, 200, url);
    const html = await response.text();
    const canonicals = [...html.matchAll(/<link[^>]*rel="canonical"[^>]*href="([^"]+)"[^>]*>/g)];
    assert.deepEqual(canonicals.map((match) => match[1]), [url]);
  }
  assert.doesNotMatch(sitemap, /\/(login|account|admin|api|auth)(?:<|\/)/);
});
