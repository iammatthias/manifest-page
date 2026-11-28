#!/usr/bin/env python3
"""Check signer capability/interaction contracts; no real provider is exercised.

Synthetic capability descriptions exercise JSON structure only. They cannot
establish an unattended provider, credential ownership, approval, custody or
production assurance. Negative assertion checks use public software-key data.
"""
from __future__ import annotations

import argparse
import copy
import hashlib
import importlib.util
import json
import sys
from pathlib import Path

from jsonschema import Draft202012Validator, FormatChecker, ValidationError
from referencing import Registry, Resource

ROOT=Path(__file__).resolve().parents[1]
BASE="https://manifest.page/schemas/v1/"
SCHEMAS={json.loads(path.read_text())["$id"]:json.loads(path.read_text()) for path in sorted((ROOT/"schemas").glob("*.schema.json"))}
REGISTRY=Registry().with_resources((sid,Resource.from_contents(schema)) for sid,schema in SCHEMAS.items())
module_spec=importlib.util.spec_from_file_location("manifest_actor_protocol_reference",ROOT/"conformance/reference.py")
reference=importlib.util.module_from_spec(module_spec)
module_spec.loader.exec_module(reference)
UUID="12345678-1234-4234-8234-123456789abc"


def changed(value,**updates):
    result=copy.deepcopy(value)
    result.update(updates)
    return result


def validate(schema,definition,value):
    reference.jcs(value)
    Draft202012Validator({"$ref":BASE+schema+".schema.json#/$defs/"+definition},registry=REGISTRY,
                         format_checker=FormatChecker()).validate(value)
    return value


def unavailable():
    return {"adapterId":None,"adapterVersion":None,"credentialProfile":None,"credentialOwner":"unspecified",
            "approvalMode":"unavailable","registrationAvailability":"unavailable","assertionAvailability":"unavailable",
            "unattendedSupport":"unverified","evidenceStatus":"unverified","executionContext":"unavailable"}


def synthetic_description():
    # This sample is deliberately unverified. Tests that alter evidenceStatus
    # verify field constraints only; they perform no provider qualification.
    return {"adapterId":"schema-fixture-adapter","adapterVersion":"1","credentialProfile":"webauthn-es256-v1",
            "credentialOwner":"agent","approvalMode":"unattended","registrationAvailability":"unverified",
            "assertionAvailability":"unverified","unattendedSupport":"unverified","evidenceStatus":"unverified",
            "executionContext":"mediated-studio-browser"}


def capabilities(surface="studio",signer=None):
    return {"surface":surface,"persistentStorage":True,"webAuthn":surface=="studio","userVerification":"unknown",
            "offlineAssetsReady":False,"signer":unavailable() if signer is None else signer,"operations":["system.describe"]}


def check():
    results=[]
    def expect(name,action,reject=False):
        try:
            value=action()
            if reject:
                raise AssertionError("Expected rejection; input was accepted")
            if value is False:
                raise AssertionError("Predicate was false")
            results.append({"id":f"AC-{len(results)+1:03}","name":name,"status":"passed","outcome":"accepted"})
        except (ValidationError,reference.ProtocolError,ValueError) as exc:
            results.append({"id":f"AC-{len(results)+1:03}","name":name,"status":"passed" if reject else "failed","outcome":"rejected","exception":type(exc).__name__,"detail":str(exc).splitlines()[0][:300]})
        except Exception as exc:
            results.append({"id":f"AC-{len(results)+1:03}","name":name,"status":"failed","outcome":"unexpected","exception":type(exc).__name__,"detail":str(exc)[:300]})
    expect("Unavailable signer is an explicit closed capability object",lambda:validate("api","SignerCapabilities",unavailable()))
    for owner in ("human","agent"):
        for approval in ("unattended","approval-required"):
            expect(f"Credential owner {owner} is independent of approval mode {approval}",lambda owner=owner,approval=approval:validate("api","SignerCapabilities",changed(synthetic_description(),credentialOwner=owner,approvalMode=approval)))
    expect("Unknown credential ownership remains explicit",lambda:validate("api","SignerCapabilities",changed(synthetic_description(),credentialOwner="unspecified")))
    expect("Signer metadata rejects private keys",lambda:validate("api","SignerCapabilities",changed(synthetic_description(),privateKey="not-a-key")),True)
    expect("Signer metadata rejects provider store paths",lambda:validate("api","SignerCapabilities",changed(synthetic_description(),credentialStore="/untrusted/path")),True)
    expect("Signer rejects an ordinary-key credential profile",lambda:validate("api","SignerCapabilities",changed(synthetic_description(),credentialProfile="ed25519-key")),True)
    expect("Signer rejects unknown execution contexts",lambda:validate("api","SignerCapabilities",changed(synthetic_description(),executionContext="arbitrary-origin")),True)
    expect("Unavailable context cannot advertise an available assertion",lambda:validate("api","SignerCapabilities",changed(unavailable(),assertionAvailability="available")),True)
    expect("Null adapter cannot claim a Studio provider context",lambda:validate("api","SignerCapabilities",changed(unavailable(),executionContext="studio-browser")),True)
    expect("Unverified evidence cannot claim supported unattended behavior",lambda:validate("api","SignerCapabilities",changed(synthetic_description(),unattendedSupport="supported")),True)
    expect("Test-only evidence cannot claim supported unattended behavior",lambda:validate("api","SignerCapabilities",changed(synthetic_description(),unattendedSupport="supported",evidenceStatus="test-only")),True)
    expect("Supported unattended claim structurally requires production evidence and profile",lambda:validate("api","SignerCapabilities",changed(synthetic_description(),unattendedSupport="supported",evidenceStatus="production-validated")))
    expect("Production evidence cannot substitute for a missing credential profile",lambda:validate("api","SignerCapabilities",changed(synthetic_description(),unattendedSupport="supported",evidenceStatus="production-validated",credentialProfile=None)),True)
    expect("Approval-required adapter may report interaction-required ceremony",lambda:validate("api","SignerCapabilities",changed(synthetic_description(),approvalMode="approval-required",registrationAvailability="interaction-required",assertionAvailability="interaction-required")))
    expect("Available ceremony rejects unavailable approval mode",lambda:validate("api","SignerCapabilities",changed(synthetic_description(),approvalMode="unavailable",assertionAvailability="available")),True)
    expect("Available ceremony requires a declared adapter version",lambda:validate("api","SignerCapabilities",changed(synthetic_description(),adapterVersion=None,registrationAvailability="available")),True)
    expect("Interaction-required ceremony requires WebAuthn profile",lambda:validate("api","SignerCapabilities",changed(synthetic_description(),credentialProfile=None,assertionAvailability="interaction-required")),True)
    expect("Available ceremony requires a declared adapter ID",lambda:validate("api","SignerCapabilities",changed(synthetic_description(),adapterId=None,registrationAvailability="available")),True)
    expect("Studio capabilities include a signer record",lambda:validate("api","Capabilities",capabilities(signer=synthetic_description())))
    expect("Mediated CLI descriptor retains a Studio execution context",lambda:validate("api","Capabilities",capabilities("cli",synthetic_description())))
    expect("Reader capabilities expose unavailable signing",lambda:validate("api","Capabilities",capabilities("reader")))
    expect("Reader cannot advertise a working Studio signing context",lambda:validate("api","Capabilities",capabilities("reader",synthetic_description())),True)
    missing=capabilities(); missing.pop("signer")
    expect("Capability discovery cannot omit the signer state",lambda:validate("api","Capabilities",missing),True)
    expect("Caller data cannot choose signer policy in publisher.create",lambda:validate("api","publisher_create_Params",{"projectId":UUID,"expectedRevision":0,"displayLabel":"Fixture","signer":synthetic_description()}),True)
    expect("Publication records cannot select a credential provider",lambda:validate("protocol","Publication",changed(json.loads((ROOT/"conformance/fixtures/publication.canonical.json").read_text()),signer=synthetic_description())),True)
    draft=json.loads((ROOT/"fixtures/draft-share.json").read_text())
    expect("Imported drafts cannot select approval mode",lambda:validate("draft","DraftShare",changed(draft,approvalMode="unattended")),True)
    core=json.loads((ROOT/"operations.json").read_text())["operations"]
    extension=json.loads((ROOT/"print-export.operations.json").read_text())["operations"]
    signing=[op for op in core if op["requiresPasskey"]]
    expect("Existing five credential/signing services remain shared by humans and agents",lambda:{op["name"] for op in signing}=={"publisher.create","publisher.addCredential","publisher.retireCredential","edition.publish","catalog.publish"})
    for op in signing:
        expect(f"{op['name']} defers interaction to signer policy in the Studio origin",lambda op=op:op["interactionRequirement"]=="signer-policy" and op["requiresUserGesture"] is False and op["surfaces"]==["studio"])
    expect("Native print retains unconditional browser-activation metadata",lambda:all(op["interactionRequirement"]=="browser-activation" and op["requiresUserGesture"] and not op["requiresPasskey"] for op in core if op["name"]=="print.open"))
    expect("All non-signing/non-print-dialog operations declare no unconditional interaction",lambda:all(op["interactionRequirement"]=="none" and not op["requiresUserGesture"] for op in core+extension if not op["requiresPasskey"] and op["name"]!="print.open"))
    expect("No agent-only publishing endpoint was added",lambda:not any(op["name"].startswith("agent.") or op["name"].startswith("signer.") for op in core))
    schema=SCHEMAS[BASE+"protocol.schema.json"]
    for filename in ("wrong-origin.bundle.json","wrong-rp.bundle.json","missing-user-verification.bundle.json","tampered-signature.bundle.json"):
        bundle=json.loads((ROOT/"conformance/fixtures"/filename).read_text())
        expect(f"Actor metadata never relaxes {filename} rejection",lambda bundle=bundle:reference.verify_crypto_bundle(bundle,schema),True)
    bundle,context=reference.make_bundle()
    no_presence=copy.deepcopy(bundle)
    no_presence["authorization"]=reference.make_software_proof(context["private"],context["descriptor"],"snapshot",reference.snapshot_hash(bundle["snapshot"]),"actor-missing-presence",flags=0x04)
    expect("User-presence remains required alongside user-verification",lambda:reference.verify_crypto_bundle(no_presence,schema),True)
    paths=[ROOT/"schemas/api.schema.json",ROOT/"operations.json",ROOT/"print-export.operations.json",ROOT/"conformance/reference.py",Path(__file__)]
    artifacts=[{"path":str(path.relative_to(ROOT)),"sha256":hashlib.sha256(path.read_bytes()).hexdigest(),"bytes":path.stat().st_size} for path in paths]
    passed=sum(row["status"]=="passed" for row in results)
    return {"kind":"actor-signer-capability-contract","status":"passed" if passed==len(results) else "failed","checks":len(results),"passed":passed,"failed":len(results)-passed,"artifacts":artifacts,"results":results,
            "applicationQAExecuted":False,"realProviderValidated":False,"unattendedProviderValidated":False,"approvalProviderValidated":False,"realPasskeyCeremonyValidated":False,
            "fixtureClass":"SYNTHETIC CAPABILITY DESCRIPTIONS AND PUBLIC SOFTWARE-KEY NEGATIVE FIXTURES",
            "scope":"Closed capability schemas, owner/approval separation, operation interaction metadata, origin-isolated catalog declarations, import rejection and unchanged cryptographic negative cases. No adapter, real ceremony, credential custody, approver or unattended runtime is exercised or qualified."}


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--report",type=Path,default=ROOT/"signer-contract-validation.json")
    args=parser.parse_args()
    report=check()
    args.report.write_text(json.dumps(report,indent=2)+"\n")
    print(json.dumps({key:report[key] for key in ("kind","status","checks","passed","failed","applicationQAExecuted","realProviderValidated","unattendedProviderValidated")},indent=2))
    if report["failed"]:
        print(json.dumps([row for row in report["results"] if row["status"]!="passed"],indent=2))
    return 0 if report["status"]=="passed" else 1


if __name__=="__main__":
    try:
        sys.exit(main())
    except (OSError,ValueError) as exc:
        print(json.dumps({"kind":"actor-signer-capability-contract","status":"failed","error":str(exc),"applicationQAExecuted":False},indent=2))
        sys.exit(1)
