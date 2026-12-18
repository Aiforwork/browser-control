import test from "node:test";
import assert from "node:assert/strict";
import { normalizeOrigin, normalizePolicy, originAllowed, targetOrigins, urlOrigin, checkPolicy, POLICY_DEFAULTS } from "../../lib/policy.js";

test("file URL has an opaque-safe explicit policy identity",()=>{
 const url="file:///D:/local%20folder/page.html";
 assert.equal(urlOrigin(url),"file://");
 assert.deepEqual(targetOrigins("navigate",{url}),["file://"]);
 assert.equal(normalizeOrigin("file://"),"file://");
 assert.equal(originAllowed("file://",[]),false);
 assert.equal(originAllowed("file://",["*"]),false);
 assert.equal(originAllowed("file://",["file://"]),true);
 assert.equal(originAllowed("https://example.test",[]),true);
});

test("file navigation needs an explicit local-file allowlist entry",()=>{
 const url="file:///D:/local/page.html";
 const denied=checkPolicy(POLICY_DEFAULTS,{tool:"navigate",args:{url}});
 assert.equal(denied.ok,false);
 assert.equal(denied.code,"E_POLICY_DENIED");
 assert.equal(denied.details.origin,"file://");
 const allowed=checkPolicy({...POLICY_DEFAULTS,allowedOrigins:["file://"]},{tool:"navigate",args:{url}});
 assert.equal(allowed.ok,true);
});

test("file allowlist accepts only the exact opaque file origin token",()=>{
 assert.equal(normalizeOrigin("file://localhost/C:/x"),null);
 assert.equal(normalizeOrigin("file:///D:/x"),null);
 assert.equal(normalizeOrigin("file:////server/share"),null);
 assert.throws(()=>normalizePolicy({allowedOrigins:["file://localhost/C:/x"]}),/origin khong hop le/);
});
