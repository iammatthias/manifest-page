#!/usr/bin/env python3
"""Check default-off RSS policy without implementing feed generation or hosting.

Only schemas, publication-policy interpretation, local-setting contracts and
public SOFTWARE-KEY snapshot fixtures are exercised. No browser, real passkey,
application persistence, XML feed exporter or network endpoint is used.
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
SCHEMAS={json.loads(path.read_text())["$id"]:json.loads(path.read_text())
         for path in sorted((ROOT/"schemas").glob("*.schema.json"))}
REGISTRY=Registry().with_resources((sid,Resource.from_contents(schema)) for sid,schema in SCHEMAS.items())
module_spec=importlib.util.spec_from_file_location("manifest_rss_protocol_reference",ROOT/"conformance/reference.py")
reference=importlib.util.module_from_spec(module_spec)
module_spec.loader.exec_module(reference)
UUID="12345678-1234-4234-8234-123456789abc"
PUBLICATION=json.loads((ROOT/"conformance/fixtures/publication.canonical.json").read_text())


def changed(value,**updates):
    result=copy.deepcopy(value)
    result.update(updates)
    return result


def validate(schema,definition,value):
    reference.jcs(value)
    Draft202012Validator({"$ref":BASE+schema+".schema.json#/$defs/"+definition},
                         registry=REGISTRY,format_checker=FormatChecker()).validate(value)
    return value


def create_params():
    return {"projectId":UUID,"expectedRevision":0,"publisherId":PUBLICATION["publisherId"],
            "title":"Policy fixture","description":"Local opt-in check","branding":None}


def local_publication():
    return {"publicationId":PUBLICATION["publicationId"],"seed":PUBLICATION["seed"],"settingsRevision":1,
            "title":PUBLICATION["title"],"description":PUBLICATION["description"],"branding":PUBLICATION["branding"],
            "frozenPublicationHash":reference.record_hash(PUBLICATION),"head":None}


def signed_policy_bundle(history_policy,current_policy):
    """Build isolated public software-key fixtures; original files stay intact."""
    original,context=reference.make_bundle()
    historical=copy.deepcopy(context["publication"])
    if history_policy is not None:
        historical["rssEnabled"]=history_policy
    historical_hash=reference.record_hash(historical)
    edition=changed(context["edition"],publicationHash=historical_hash)
    edition_hash=reference.record_hash(edition)
    current=changed(historical,revision=2,previous=historical_hash)
    current.pop("rssEnabled",None)
    if current_policy is not None:
        current["rssEnabled"]=current_policy
    current_hash=reference.record_hash(current)
    manifest=copy.deepcopy(next(entry["record"] for entry in original["records"] if entry["record"]["kind"]=="manifest"))
    manifest["publications"][0].update({"publicationHash":current_hash,"head":edition_hash,
        "editions":[{"editionHash":edition_hash,"sequence":edition["sequence"],"title":edition["title"],"createdAt":edition["createdAt"]}]})
    manifest["featuredEdition"]=edition_hash
    records=[entry["record"] for entry in original["records"] if entry["record"]["kind"] in ("publisher","document","source")]
    records.extend([historical,current,edition,manifest])
    pairs=sorted([(reference.record_hash(record),record) for record in records],key=lambda pair:reference.unb64(pair[0],32))
    leaves=[reference.unb64(pair[0],32) for pair in pairs]
    snapshot=changed(original["snapshot"],manifestHash=reference.record_hash(manifest),treeRoot=reference.b64(reference.merkle_root(leaves)),
                     leafCount=len(leaves),sequence=2,previous=reference.snapshot_hash(original["snapshot"]))
    authorization=reference.make_software_proof(context["private"],context["descriptor"],"snapshot",reference.snapshot_hash(snapshot),
        "rss-policy-fixture-"+str(history_policy)+"-"+str(current_policy))
    return {"v":1,"kind":"bundle","snapshot":snapshot,"authorization":authorization,
            "authorityChain":original["authorityChain"],
            "records":[{"hash":key,"record":record,"proof":{"index":index,"siblings":[reference.b64(sibling) for sibling in reference.inclusion_proof(leaves,index)]}}
                       for index,(key,record) in enumerate(pairs)]}


def effective_policy(bundle):
    reference.verify_crypto_bundle(bundle,SCHEMAS[BASE+"protocol.schema.json"])
    records={entry["hash"]:entry["record"] for entry in bundle["records"]}
    manifest=records[bundle["snapshot"]["manifestHash"]]
    return reference.rss_policy_from_manifest(manifest,records,PUBLICATION["publicationId"])


def check():
    results=[]
    def expect(name,action,reject=False):
        try:
            value=action()
            if reject:
                raise AssertionError("Expected rejection; input was accepted")
            if value is False:
                raise AssertionError("Predicate was false")
            results.append({"id":f"RC-{len(results)+1:03}","name":name,"status":"passed","outcome":"accepted"})
        except (ValidationError,reference.ProtocolError,ValueError) as exc:
            results.append({"id":f"RC-{len(results)+1:03}","name":name,"status":"passed" if reject else "failed","outcome":"rejected","exception":type(exc).__name__,"detail":str(exc).splitlines()[0][:300]})
        except Exception as exc:
            results.append({"id":f"RC-{len(results)+1:03}","name":name,"status":"failed","outcome":"unexpected","exception":type(exc).__name__,"detail":str(exc)[:300]})

    publication_schema=SCHEMAS[BASE+"protocol.schema.json"]["$defs"]["Publication"]
    expect("Wire RSS field is optional and explicitly boolean/default-off",lambda:publication_schema["properties"]["rssEnabled"]=={"type":"boolean","default":False} and "rssEnabled" not in publication_schema["required"])
    expect("Existing publication fixture without policy remains valid",lambda:validate("protocol","Publication",PUBLICATION))
    expect("Absent policy means disabled",lambda:reference.publication_rss_enabled(PUBLICATION) is False)
    expect("Explicit false policy means disabled",lambda:reference.publication_rss_enabled(changed(PUBLICATION,rssEnabled=False)) is False)
    expect("Explicit true policy enables the publication policy",lambda:reference.publication_rss_enabled(changed(PUBLICATION,rssEnabled=True)) is True)
    for bad in (0,1,"true",None):
        expect(f"Wire policy rejects non-boolean {bad!r}",lambda bad=bad:validate("protocol","Publication",changed(PUBLICATION,rssEnabled=bad)),True)
        expect(f"Semantic policy rejects non-boolean {bad!r}",lambda bad=bad:reference.publication_rss_enabled(changed(PUBLICATION,rssEnabled=bad)),True)
    original_bytes=reference.jcs(PUBLICATION)
    reference.publication_rss_enabled(PUBLICATION)
    expect("Default interpretation never inserts bytes into signed publication",lambda:reference.jcs(PUBLICATION)==original_bytes and "rssEnabled" not in PUBLICATION)
    expect("Explicit false and omitted policy have distinct record commitments",lambda:reference.record_hash(PUBLICATION)!=reference.record_hash(changed(PUBLICATION,rssEnabled=False)))
    params=create_params()
    expect("Create accepts omitted policy",lambda:validate("api","publication_create_Params",params))
    expect("Create contract declares false as its default",lambda:SCHEMAS[BASE+"api.schema.json"]["$defs"]["publication_create_Params"]["properties"]["rssEnabled"]["default"] is False)
    expect("Create accepts explicit opt-in",lambda:validate("api","publication_create_Params",changed(params,rssEnabled=True)))
    expect("Create accepts explicit opt-out",lambda:validate("api","publication_create_Params",changed(params,rssEnabled=False)))
    expect("Create rejects string opt-in",lambda:validate("api","publication_create_Params",changed(params,rssEnabled="yes")),True)
    update={"projectId":UUID,"publicationId":PUBLICATION["publicationId"],"expectedRevision":1,"title":PUBLICATION["title"],
            "description":PUBLICATION["description"],"branding":PUBLICATION["branding"]}
    expect("Update requires an explicit policy value",lambda:validate("api","publication_update_Params",update),True)
    expect("Update accepts explicit opt-in",lambda:validate("api","publication_update_Params",changed(update,rssEnabled=True)))
    expect("Update accepts explicit opt-out",lambda:validate("api","publication_update_Params",changed(update,rssEnabled=False)))
    expect("Legacy local settings remain importable without policy",lambda:validate("local-data","LocalPublication",local_publication()))
    expect("New current settings require an explicit boolean",lambda:validate("local-data","CurrentLocalPublication",local_publication()),True)
    expect("New current settings carry explicit false",lambda:validate("local-data","CurrentLocalPublication",changed(local_publication(),rssEnabled=False)))
    expect("New current settings carry explicit true",lambda:validate("local-data","CurrentLocalPublication",changed(local_publication(),rssEnabled=True)))
    expect("Create response cannot omit resolved RSS settings",lambda:validate("api","publication_create_Data",{"publication":local_publication(),"projectRevision":1}),True)
    expect("Create response reports resolved RSS settings",lambda:validate("api","publication_create_Data",{"publication":changed(local_publication(),rssEnabled=False),"projectRevision":1}))
    draft=json.loads((ROOT/"fixtures/draft-share.json").read_text())
    expect("DraftShare cannot activate RSS",lambda:validate("draft","DraftShare",changed(draft,publication=changed(draft["publication"],rssEnabled=True))),True)
    expect("DraftShare cannot carry publication RSS settings at all",lambda:validate("draft","DraftShare",changed(draft,publication=changed(draft["publication"],rssEnabled=False))),True)
    legacy=json.loads((ROOT/"conformance/fixtures/valid.bundle.json").read_text())
    expect("Existing signed fixture has effective default-off policy",lambda:effective_policy(legacy) is False)
    enabled=signed_policy_bundle(False,True)
    disabled=signed_policy_bundle(True,False)
    omitted=signed_policy_bundle(True,None)
    expect("Selected signed opt-in governs older disabled edition configuration",lambda:effective_policy(enabled) is True)
    expect("Selected signed opt-out governs older enabled edition configuration",lambda:effective_policy(disabled) is False)
    expect("Selected missing policy stays disabled despite enabled historical edition",lambda:effective_policy(omitted) is False)
    expect("A received enabled snapshot retains its own policy after a separate opt-out snapshot",lambda:effective_policy(enabled) is True and effective_policy(disabled) is False)
    tampered=copy.deepcopy(enabled)
    next(entry for entry in tampered["records"] if entry["record"]["kind"]=="publication" and entry["record"]["revision"]==2)["record"]["rssEnabled"]=False
    expect("Changing policy without a new record commitment/proof is rejected",lambda:effective_policy(tampered),True)
    records={entry["hash"]:entry["record"] for entry in enabled["records"]}
    manifest=records[enabled["snapshot"]["manifestHash"]]
    current_hash=manifest["publications"][0]["publicationHash"]
    missing={key:value for key,value in records.items() if key!=current_hash}
    expect("Missing selected configuration does not borrow history's policy",lambda:reference.rss_policy_from_manifest(manifest,missing,PUBLICATION["publicationId"]),True)
    source_paths=[ROOT/"conformance/reference.py",ROOT/"schemas/protocol.schema.json",ROOT/"schemas/local-data.schema.json",ROOT/"schemas/api.schema.json",Path(__file__)]
    artifacts=[{"path":str(path.relative_to(ROOT)),"sha256":hashlib.sha256(path.read_bytes()).hexdigest(),"bytes":path.stat().st_size} for path in source_paths]
    passed=sum(row["status"]=="passed" for row in results)
    return {"kind":"rss-policy-contract","status":"passed" if passed==len(results) else "failed","checks":len(results),"passed":passed,"failed":len(results)-passed,
            "fixtureClass":reference.LABEL,"artifacts":artifacts,"results":results,"applicationQAExecuted":False,
            "realPasskeyCeremonyValidated":False,"contentPolicyValidated":False,"feedXmlGenerated":False,"feedHostingImplemented":False,
            "scope":"Optional boolean/default-off wire and local schemas, explicit SDK update semantics, selected signed-catalog policy evaluation, and public software-key cryptographic fixtures only. Existing-reader forward compatibility, application behavior, XML generation, autodiscovery and hosted subscription transport are not established."}


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--report",type=Path,default=ROOT/"rss-contract-validation.json")
    args=parser.parse_args()
    report=check()
    args.report.write_text(json.dumps(report,indent=2)+"\n")
    print(json.dumps({key:report[key] for key in ("kind","status","checks","passed","failed","applicationQAExecuted","feedXmlGenerated")},indent=2))
    if report["failed"]:
        print(json.dumps([row for row in report["results"] if row["status"]!="passed"],indent=2))
    return 0 if report["status"]=="passed" else 1


if __name__=="__main__":
    try:
        sys.exit(main())
    except (OSError,ValueError) as exc:
        print(json.dumps({"kind":"rss-policy-contract","status":"failed","error":str(exc),"applicationQAExecuted":False},indent=2))
        sys.exit(1)
