// Cloudflare Pages Function: every request to /api/* goes to the app's back end.
import { handle } from "../../lib/app.mjs";

export async function onRequest({ request, env }) {
  const cf = request.cf || {};
  return handle(request, {
    env,
    ip: request.headers.get("CF-Connecting-IP"),
    geo: { latitude: cf.latitude, longitude: cf.longitude, city: cf.city, country: { name: cf.country } },
  });
}
