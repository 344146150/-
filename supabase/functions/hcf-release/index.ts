// Public APK metadata only. The client key is distributed with the app.
const source = "https://github.com/344146150/-/releases/latest/download/update.json";
const clientKey = "hcf-release-android-v1";
let cached: { value: unknown; expires: number } | undefined;

Deno.serve(async request => {
  if (request.method !== "GET" || request.headers.get("x-hcf-key") !== clientKey)
    return new Response(null, {status:403});
  if (cached && cached.expires > Date.now()) return Response.json(cached.value);
  try {
    const response = await fetch(source, {signal:AbortSignal.timeout(5000)});
    if (!response.ok) return new Response(null,{status:502});
    const value = await response.json();
    if (!value.tag_name || !value.assets?.length) return new Response(null,{status:502});
    cached = {value, expires:Date.now()+300000};
    return Response.json(value);
  } catch {
    return new Response(null,{status:502});
  }
});
