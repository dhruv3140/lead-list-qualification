import test from "node:test";
import assert from "node:assert/strict";
import { cleanCompanyName, cleanFirstName, postFitCheck, isValidEmail } from "../src/lib/clean.ts";

test("company names", () => {
  assert.equal(cleanCompanyName("Forceget Supply Chain Logistics - Powered by AI"), "Forceget Supply Chain Logistics");
  assert.equal(cleanCompanyName("TFWW, Inc (TForce Worldwide)"), "TForce Worldwide");
  assert.equal(cleanCompanyName("Acme Inc"), "Acme");
  assert.equal(cleanCompanyName("Northwind LLC"), "Northwind");
  assert.equal(cleanCompanyName("Example Ltd."), "Example");
  assert.equal(cleanCompanyName("Foo Pte Ltd"), "Foo");
  assert.equal(cleanCompanyName("Bar Co., Ltd."), "Bar");
  assert.equal(cleanCompanyName("Baz L.L.C."), "Baz");
  assert.equal(cleanCompanyName("Quarry (now Marketbridge)"), "Marketbridge");
  assert.equal(cleanCompanyName("J2 Resources, LLC"), "J2 Resources");
});
test("first names", () => {
  assert.equal(cleanFirstName("Dr. Jane"), "Jane");
  assert.equal(cleanFirstName("Prof. John"), "John");
  assert.equal(cleanFirstName("Dr. Mary Ann"), "Mary");
  assert.equal(cleanFirstName("Jane Smith"), "Jane Smith");
  assert.equal(cleanFirstName("Mr Bob"), "Bob");
  assert.equal(cleanFirstName("Anna 🚀"), "Anna");
  assert.equal(cleanFirstName("Doris"), "Doris");
});
test("post checks", () => {
  assert.equal(postFitCheck("jane@gmail.com", "https://acme.com"), "personal_email");
  assert.equal(postFitCheck("jane@gmail.com", "https://gmail.com"), "ok");
  assert.equal(postFitCheck("lee@otherco.com", "https://acme.com"), "domain_mismatch");
  assert.equal(postFitCheck("pat@acme.io", "https://acme.com"), "ok");
  assert.equal(postFitCheck("john@acme.com", "https://www.acme.com/about"), "ok");
  assert.equal(postFitCheck("a@filtec.com", "https://linktr.ee/filtec"), "ok");
  assert.equal(postFitCheck("a@mail.acme.co.uk", "https://acme.com"), "ok");
});
test("emails", () => {
  assert.ok(isValidEmail("a.b+c@x-y.co"));
  assert.ok(!isValidEmail("b@b"));
  assert.ok(!isValidEmail("a@@b.com"));
  assert.ok(!isValidEmail("a b@c.com"));
});
