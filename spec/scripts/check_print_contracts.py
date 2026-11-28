#!/usr/bin/env python3
"""Check local print/optional-export contracts and independent imposition math.

This exercises schemas, integer geometry, digest domains, resource boundaries,
and a small semantic reference. It does not implement a typesetter, glyph
shaper, browser print adapter, PDF exporter, SVG exporter, or printer driver.
All fixture values are synthetic or come from the public software-key corpus.
"""
from __future__ import annotations

import argparse
import copy
import hashlib
import importlib.util
import json
import sys
from fractions import Fraction
from pathlib import Path

from jsonschema import Draft202012Validator, FormatChecker, ValidationError
from referencing import Registry, Resource

ROOT = Path(__file__).resolve().parents[1]
BASE = "https://manifest.page/schemas/v1/"
SCHEMAS = {json.loads(path.read_text())["$id"]: json.loads(path.read_text())
           for path in sorted((ROOT / "schemas").glob("*.schema.json"))}
REGISTRY = Registry().with_resources((sid, Resource.from_contents(schema))
                                     for sid, schema in SCHEMAS.items())
module_spec = importlib.util.spec_from_file_location("manifest_print_protocol_reference", ROOT / "conformance/reference.py")
reference = importlib.util.module_from_spec(module_spec)
module_spec.loader.exec_module(reference)
POLICY = json.loads((ROOT / "policy.json").read_text())
PRINT = POLICY.get("print", {"recipeBytes":65536,"planBytes":33554432,"logicalPages":64,"bookletPages":32,"previewPageLimit":4,"previewRasterBytes":33554432,"layoutCandidates":64,"glyphs":300000,"imageOccurrences":256,"layoutDeadlineMs":15000,"cancelAckMs":500})
EXPORT = POLICY.get("printExport", {"pdfBytes":20971520,"svgTotalBytes":20971520,"svgFiles":512,"pens":8,"plotMarks":100000,"plotSegments":500000,"plotSampleCells":1000000,"plotDeadlineMs":30000})
UUID = "12345678-1234-4234-8234-123456789abc"
HASH = reference.b64(bytes(32))
OTHER_HASH = reference.b64(bytes([1]) * 32)
PAPERS = {"A4": (297000,210000), "A3": (420000,297000)}
EDITION = json.loads((ROOT / "conformance/fixtures/edition.canonical.json").read_text())
EDITION_HASH = reference.record_hash(EDITION)
DOCUMENT_HASH = EDITION["documentHash"]
BUNDLE = json.loads((ROOT / "conformance/fixtures/valid.bundle.json").read_text())
SNAPSHOT_HASH = reference.snapshot_hash(BUNDLE["snapshot"])


def validate(schema, definition, value):
    # The publication's canonical integer subset rejects integral JSON floats,
    # booleans used as numbers, unsafe integers and malformed Unicode.
    reference.jcs(value)
    Draft202012Validator({"$ref": BASE + schema + ".schema.json#/$defs/" + definition},
                         registry=REGISTRY, format_checker=FormatChecker()).validate(value)
    return value


def changed(value, **updates):
    result = copy.deepcopy(value)
    result.update(updates)
    return result


def recipe(paper="A4", fmt="mini8"):
    return {"v":1,"kind":"print-recipe","editionHash":EDITION_HASH,"documentHash":DOCUMENT_HASH,
            "paper":paper,"format":fmt,"style":"literary","bodyMilliPt":9000 if fmt == "mini8" else 10000,
            "lineHeightMillionths":1400000,"sheetInsetUm":5000,
            "panelMarginUm":{"mini8":4000,"booklet":8000,"reading":15000}[fmt],
            "showPageNumbers":True,"showGuides":False,"includeColophon":True,
            "imagePlacements":[],"acknowledgedWarnings":[]}


def proof_settings(paper="A4", fmt="mini8", pages=8):
    value=recipe(paper,fmt)
    return {"v":1,"kind":"print-proof-settings","paper":paper,"format":fmt,"logicalPages":pages,
            "sheetInsetUm":value["sheetInsetUm"],"panelMarginUm":value["panelMarginUm"],"showGuides":True}


def validate_recipe(value, expected_edition=EDITION_HASH, expected_document=DOCUMENT_HASH):
    validate("print","PrintRecipe",value)
    if len(reference.jcs(value)) > PRINT["recipeBytes"]:
        raise ValueError("Recipe byte limit exceeded")
    if value["editionHash"] != expected_edition or value["documentHash"] != expected_document:
        raise ValueError("Recipe is bound to different edition/document bytes")
    occurrences=[placement["occurrenceId"] for placement in value["imagePlacements"]]
    if len(occurrences) != len(set(occurrences)):
        raise ValueError("Duplicate image occurrence")
    return value


def page_geometry(paper, fmt):
    width,height=PAPERS[paper]
    if fmt == "mini8":
        return width//4,height//2,width,height
    if fmt == "booklet":
        return width//2,height,width,height
    if fmt == "reading":
        return height,width,height,width
    raise ValueError("Unsupported print format")


def impose(paper, fmt, pages):
    """Independent integer geometry; logical page numbers are one-based."""
    settings=proof_settings(paper,fmt,pages)
    validate("print","ProofSettings",settings)
    pw,ph,sw,sh=page_geometry(paper,fmt)
    def panel(page,x,y,rotation=0):
        return {"pageNumber":page,"box":{"xUm":x,"yUm":y,"widthUm":pw,"heightUm":ph},"rotation":rotation}
    def side(sheet,face,panels):
        return {"sheetNumber":sheet,"side":face,"widthUm":sw,"heightUm":sh,"panels":panels,"guides":[]}
    if fmt == "mini8":
        return [side(1,"front",[panel(page,column*pw,row*ph,180 if row == 0 else 0)
                                for row,row_pages in enumerate(((7,6,5,4),(8,1,2,3)))
                                for column,page in enumerate(row_pages)])]
    if fmt == "booklet":
        result=[]
        for i in range(pages//4):
            result.append(side(i+1,"front",[panel(pages-2*i,0,0),panel(1+2*i,pw,0)]))
            result.append(side(i+1,"back",[panel(2+2*i,0,0),panel(pages-1-2*i,pw,0)]))
        return result
    return [side(page,"front",[panel(page,0,0)]) for page in range(1,pages+1)]


def check_imposition(paper, fmt, pages):
    sides=impose(paper,fmt,pages)
    for side in sides:
        validate("print","SheetSide",side)
        for panel in side["panels"]:
            box=panel["box"]
            if box["xUm"]+box["widthUm"] > side["widthUm"] or box["yUm"]+box["heightUm"] > side["heightUm"]:
                raise ValueError("Panel exceeds physical paper")
    order=[panel["pageNumber"] for side in sides for panel in side["panels"]]
    if sorted(order) != list(range(1,pages+1)):
        raise ValueError("Missing, duplicated or excess logical pages")
    return sides


def mini_guides(paper):
    width,height=PAPERS[paper]
    return {"verticalFolds":[width//4,width//2,3*width//4],
            "horizontalFold":height//2,
            "slit":{"from":{"xUm":width//4,"yUm":height//2},
                    "to":{"xUm":3*width//4,"yUm":height//2}}}


def safe_panel_box(side, panel, sheet_inset, panel_margin):
    box=panel["box"]
    x,y,w,h=(box[k] for k in ("xUm","yUm","widthUm","heightUm"))
    physical=(max(x+panel_margin,sheet_inset),max(y+panel_margin,sheet_inset),
              min(x+w-panel_margin,side["widthUm"]-sheet_inset),
              min(y+h-panel_margin,side["heightUm"]-sheet_inset))
    left,top,right,bottom=physical
    if right <= left or bottom <= top:
        raise ValueError("No printable panel area")
    if panel["rotation"] == 0:
        return {"xUm":left-x,"yUm":top-y,"widthUm":right-left,"heightUm":bottom-top}
    if panel["rotation"] == 180:
        return {"xUm":w-(right-x),"yUm":h-(bottom-y),"widthUm":right-left,"heightUm":bottom-top}
    raise ValueError("Fixture only supports core imposition rotations")


def validate_crop(crop):
    validate("print","CropRect",crop)
    if crop["xMillionths"]+crop["widthMillionths"] > 1000000 or crop["yMillionths"]+crop["heightMillionths"] > 1000000:
        raise ValueError("Crop exceeds source raster")
    return crop


def effective_ppi_milli(width_px,height_px,crop,width_um,height_um,rotation=0):
    validate_crop(crop)
    # (px * cropMillionths/1e6)/(um/25400)*1000; floor once.
    retained_width=width_px*crop["widthMillionths"]
    retained_height=height_px*crop["heightMillionths"]
    if rotation in (90,270):
        retained_width,retained_height=retained_height,retained_width
    return min(retained_width*25400//(1000*width_um),retained_height*25400//(1000*height_um))


def quality(ppi_milli):
    return "severe" if ppi_milli < 150000 else "warning" if ppi_milli < 200000 else "normal"


def validate_raster(command,width_px,height_px,fit="contain",zoom=1000000):
    validate("print","RasterBox",command)
    crop=validate_crop(command["sourceCrop"])
    slot,paint=command["slotBox"],command["box"]
    if (paint["xUm"]<slot["xUm"] or paint["yUm"]<slot["yUm"]
        or paint["xUm"]+paint["widthUm"]>slot["xUm"]+slot["widthUm"]
        or paint["yUm"]+paint["heightUm"]>slot["yUm"]+slot["heightUm"]):
        raise ValueError("Painted image exceeds its allocated slot")
    if fit=="cover" and paint!=slot:
        raise ValueError("Cover must fill the image slot")
    if fit=="contain" and zoom==1000000 and crop!={"xMillionths":0,"yMillionths":0,"widthMillionths":1000000,"heightMillionths":1000000}:
        raise ValueError("Unzoomed contain retains the full source")
    source_width=width_px*crop["widthMillionths"]
    source_height=height_px*crop["heightMillionths"]
    if command["rotation"] in (90,270):
        source_width,source_height=source_height,source_width
    # At most one micrometre rounding on each physical dimension.
    error=abs(paint["widthUm"]*source_height-paint["heightUm"]*source_width)
    if error>source_width+source_height:
        raise ValueError("Painted image distorts the retained source aspect ratio")
    return command


def warning_context(value,geometry,occurrence=0):
    projection={key:copy.deepcopy(item) for key,item in value.items() if key!="acknowledgedWarnings"}
    return {"sourceHash":value["editionHash"],"recipeProjection":projection,"diagnosticCode":"LOW_IMAGE_PPI",
            "sourceOccurrence":occurrence,"affectedGeometry":geometry,"fontBundleDigest":HASH,
            "engineVersion":"fixture-integer-layout/1","styleVersion":"fixture-styles/1"}


def warning_id(value,geometry,occurrence=0):
    context=warning_context(value,geometry,occurrence)
    validate("print","WarningContext",context)
    return reference.digest("manifest:print-warning:1",context)


def require_physical_view(fmt,view):
    if view=="reading" and fmt!="reading":
        raise reference.ProtocolError("INVALID_ARGUMENT","READING_FORMAT_REQUIRED")
    return True


def plotter_recipe():
    return {"v":1,"kind":"plotter-recipe","layoutDigest":HASH,"view":"imposed",
            "pens":[{"penId":1,"label":"Blue black","color":"#112233","widthUm":300},{"penId":2,"label":"Red","color":"#AA2211","widthUm":500}],
            "penOrder":[2,1],"paperColor":"#FFFFFF","algorithm":"floyd-steinberg-serpentine",
            "mark":"stipple","cellPitchUm":600,"minimumMarkLengthUm":100,
            "maximumCoverageMillionths":600000,"imageSettings":[],
            "textTreatment":{"mode":"outlines","fontDigest":None,"fill":"none"},
            "registrationMarks":True,"simplifyToleranceUm":50,"pathOrder":"nearest","allowReversal":True,
            "speedModel":{"id":"synthetic-proof-device/1","drawUmPerSecond":10000,"travelUmPerSecond":30000,"liftMilliseconds":100,"penChangeMilliseconds":10000}}


def validate_plotter(value):
    validate("print-export","PlotterRecipe",value)
    ids=[pen["penId"] for pen in value["pens"]]
    if len(ids) != len(set(ids)) or sorted(value["penOrder"]) != sorted(ids):
        raise ValueError("Pen identifiers and explicit order must agree uniquely")
    if value["cellPitchUm"] < max(pen["widthUm"] for pen in value["pens"]):
        raise ValueError("Cell pitch is smaller than a selected physical pen")
    if value["simplifyToleranceUm"] >= min(pen["widthUm"] for pen in value["pens"]):
        raise ValueError("Simplification tolerance must be smaller than every selected pen")
    occurrences=[setting["occurrenceId"] for setting in value["imageSettings"]]
    if len(occurrences) != len(set(occurrences)):
        raise ValueError("Duplicate image conversion settings")
    return value


def validate_stipple(value, minimum_length_um=100):
    validate("print-export","Stipple",value)
    dx=value["to"]["xUm"]-value["from"]["xUm"]
    dy=value["to"]["yUm"]-value["from"]["yUm"]
    if dx*dx+dy*dy < minimum_length_um*minimum_length_um:
        raise ValueError("Stipple must be a physical nonzero microstroke")
    return value


def glyph_run():
    return {"kind":"glyphRun","purpose":"content","sourceRange":{"nodeIndex":0,"startUtf16":0,"endUtf16":1},
            "text":"A","fontDigest":HASH,"faceIndex":0,"fontSizeMilliPt":9000,"direction":"ltr","color":"#000000",
            "glyphs":[{"glyphId":36,"xUm":5000,"yUm":9000,"advanceUm":2000,"clusterStartUtf16":0,"clusterEndUtf16":1}]}


def plan():
    value=recipe()
    pages=[]
    for number in range(1,9):
        pages.append({"pageNumber":number,"widthUm":74250,"heightUm":105000,
                      "contentBox":{"xUm":5000,"yUm":5000,"widthUm":64250,"heightUm":95000},
                      "blank":number != 1,"commands":[glyph_run()] if number == 1 else []})
    return {"v":1,"kind":"print-plan","jobKind":"edition","documentHash":DOCUMENT_HASH,
            "recipeDigest":reference.digest("manifest:print-recipe:1",value),"fontBundleDigest":HASH,
            "engineVersion":"fixture-integer-layout/1","styleVersion":"fixture-styles/1","paper":"A4","format":"mini8",
            "fonts":[{"fontId":"fixture-font","digest":HASH,"faceIndex":0}],"pages":pages,
            "sheetSides":impose("A4","mini8",8),
            "coverage":{"textNodes":1,"sourceUtf16Units":1,"coveredUtf16Units":1,"imageOccurrences":0,
                        "coveredImageOccurrences":0,"sourceRanges":[{"nodeIndex":0,"startUtf16":0,"endUtf16":1}],"imageOccurrenceIds":[]}}


def validate_plan(value):
    validate("print","PrintPlan",value)
    if len(reference.jcs(value)) > PRINT["planBytes"]:
        raise ValueError("Plan bytes exceed bound")
    expected=impose(value["paper"],value["format"],len(value["pages"]))
    # Guides are separately generated presentation data; check actual imposition.
    if [{**side,"guides":[]} for side in value["sheetSides"]] != expected:
        raise ValueError("Plan imposition does not match its page count and format")
    if [page["pageNumber"] for page in value["pages"]] != list(range(1,len(value["pages"])+1)):
        raise ValueError("Logical pages must be complete and ordered")
    fonts={(font["digest"],font["faceIndex"]) for font in value["fonts"]}
    glyphs=0
    images=[]
    for page in value["pages"]:
        if (page["widthUm"],page["heightUm"]) != page_geometry(value["paper"],value["format"])[:2]:
            raise ValueError("Logical page geometry differs from paper/format")
        for command in page["commands"]:
            if command["kind"] == "glyphRun":
                glyphs+=len(command["glyphs"])
                if (command["fontDigest"],command["faceIndex"]) not in fonts:
                    raise ValueError("Unresolved pinned font")
                span=command["sourceRange"]
                if span is not None and span["endUtf16"] <= span["startUtf16"]:
                    raise ValueError("Empty or reversed source range")
                for glyph in command["glyphs"]:
                    if glyph["clusterEndUtf16"] <= glyph["clusterStartUtf16"]:
                        raise ValueError("Empty or reversed glyph cluster")
                    if span is not None and not span["startUtf16"] <= glyph["clusterStartUtf16"] < glyph["clusterEndUtf16"] <= span["endUtf16"]:
                        raise ValueError("Glyph cluster escapes source range")
            elif command["kind"] == "raster":
                validate_crop(command["sourceCrop"])
                images.append(command["occurrenceId"])
    if glyphs > PRINT["glyphs"] or len(images) > PRINT["imageOccurrences"]:
        raise ValueError("Aggregate plan resource limit exceeded")
    coverage=value["coverage"]
    if coverage["coveredUtf16Units"] != coverage["sourceUtf16Units"] or coverage["coveredImageOccurrences"] != coverage["imageOccurrences"]:
        raise ValueError("Source coverage is incomplete")
    if sorted(images) != sorted(coverage["imageOccurrenceIds"]):
        raise ValueError("Image coverage and actual commands differ")
    return value


def check():
    results=[]
    def expect(name, action, reject=False):
        try:
            result=action()
            if reject:
                raise AssertionError("Expected rejection; value was accepted")
            if result is False:
                raise AssertionError("Predicate was false")
            results.append({"id":f"PC-{len(results)+1:03}","name":name,"status":"passed","outcome":"accepted"})
        except (ValidationError,reference.ProtocolError,ValueError) as exc:
            results.append({"id":f"PC-{len(results)+1:03}","name":name,"status":"passed" if reject else "failed","outcome":"rejected","exception":type(exc).__name__,"detail":str(exc).splitlines()[0][:300]})
        except Exception as exc:
            results.append({"id":f"PC-{len(results)+1:03}","name":name,"status":"failed","outcome":"unexpected","exception":type(exc).__name__,"detail":str(exc)[:300]})

    for schema_name in ("print","print-export"):
        expect(f"{schema_name} schema satisfies JSON Schema 2020-12",lambda name=schema_name:Draft202012Validator.check_schema(SCHEMAS[BASE+name+".schema.json"]))
    for paper in PAPERS:
        for fmt in ("mini8","booklet","reading"):
            expect(f"{paper} {fmt} recipe accepts explicit pinned inputs",lambda paper=paper,fmt=fmt:validate_recipe(recipe(paper,fmt)))
    value=recipe()
    expect("Recipe rejects unknown publisher/signature claims",lambda:validate_recipe(changed(value,signature="AA")),True)
    expect("Recipe rejects arbitrary stylesheet",lambda:validate_recipe(changed(value,css="body{}")),True)
    expect("Recipe rejects font URLs",lambda:validate_recipe(changed(value,fontUrl="https://example.invalid/font.woff2")),True)
    expect("Recipe rejects unknown format",lambda:validate_recipe(changed(value,format="poster")),True)
    expect("Recipe rejects unsupported paper",lambda:validate_recipe(changed(value,paper="Letter")),True)
    expect("Recipe rejects floating point geometry",lambda:validate_recipe(changed(value,sheetInsetUm=5000.0)),True)
    expect("Recipe rejects boolean font size",lambda:validate_recipe(changed(value,bodyMilliPt=True)),True)
    expect("Mini8 body rejects less than 9 pt",lambda:validate_recipe(changed(value,bodyMilliPt=8999)),True)
    expect("Booklet body rejects less than 10 pt",lambda:validate_recipe(changed(recipe(fmt="booklet"),bodyMilliPt=9999)),True)
    expect("Reading body rejects less than 10 pt",lambda:validate_recipe(changed(recipe(fmt="reading"),bodyMilliPt=9999)),True)
    expect("Line height below 1.2 is rejected",lambda:validate_recipe(changed(value,lineHeightMillionths=1199999)),True)
    expect("Recipe rejects a different Edition binding",lambda:validate_recipe(changed(value,editionHash=OTHER_HASH)),True)
    expect("Recipe rejects a different Document binding",lambda:validate_recipe(changed(value,documentHash=OTHER_HASH)),True)
    placement={"occurrenceId":0,"assetHash":HASH,"fit":"cover","focalXMillionths":500000,"focalYMillionths":500000,"zoomMillionths":4000000}
    expect("Four-times crop zoom is accepted",lambda:validate_recipe(changed(value,imagePlacements=[placement])))
    expect("Crop zoom above four-times is rejected",lambda:validate_recipe(changed(value,imagePlacements=[changed(placement,zoomMillionths=4000001)])),True)
    expect("Focal coordinate beyond the source is rejected",lambda:validate_recipe(changed(value,imagePlacements=[changed(placement,focalXMillionths=1000001)])),True)
    expect("Duplicate image occurrence controls are rejected",lambda:validate_recipe(changed(value,imagePlacements=[placement,placement])),True)
    expect("Duplicate warning acknowledgments are rejected",lambda:validate_recipe(changed(value,acknowledgedWarnings=[HASH,HASH])),True)
    expect("Warning acknowledgment must be a full canonical hash",lambda:validate_recipe(changed(value,acknowledgedWarnings=["low-ppi:0"])),True)
    expect("Recipe source hashes refer to the existing signed fixture",lambda:reference.record_hash(EDITION)==value["editionHash"] and reference.record_hash(json.loads((ROOT/"conformance/fixtures/document.canonical.json").read_text()))==value["documentHash"])
    digest=reference.digest("manifest:print-recipe:1",value)
    expect("Recipe digest uses canonical bytes and its exact domain",lambda:digest==reference.b64(hashlib.sha256(b"manifest:print-recipe:1\0"+reference.jcs(value)).digest()))
    expect("Changing a crop changes the recipe commitment",lambda:digest!=reference.digest("manifest:print-recipe:1",changed(value,imagePlacements=[placement])))
    expect("Recipe file round trip preserves canonical content",lambda:reference.parse_json(reference.jcs(value),canonical=True,limit=PRINT["recipeBytes"])==value)
    expect("Proof settings exclude publication identity",lambda:validate("print","ProofSettings",changed(proof_settings(),editionHash=EDITION_HASH)),True)
    expect("Mini8 proof has exactly eight logical pages",lambda:validate("print","ProofSettings",changed(proof_settings(),logicalPages=7)),True)
    expect("Booklet proof requires a multiple of four pages",lambda:validate("print","ProofSettings",proof_settings(fmt="booklet",pages=6)),True)
    expect("Booklet rejects more than 32 pages",lambda:validate("print","ProofSettings",proof_settings(fmt="booklet",pages=36)),True)
    expect("Reading rejects more than 64 pages",lambda:validate("print","ProofSettings",proof_settings(fmt="reading",pages=65)),True)
    for paper in PAPERS:
        expect(f"{paper} mini8 imposition is a complete bijection",lambda paper=paper:check_imposition(paper,"mini8",8))
        for pages in range(4,33,4):
            expect(f"{paper} {pages}-page booklet has bounded unique placements",lambda paper=paper,pages=pages:check_imposition(paper,"booklet",pages))
        expect(f"{paper} 64-page reading layout stays within portrait paper",lambda paper=paper:check_imposition(paper,"reading",64))
    expect("A4 mini panels are exactly 74.25 by 105 mm",lambda:page_geometry("A4","mini8")[:2]==(74250,105000))
    expect("A3 mini panels are exactly 105 by 148.5 mm",lambda:page_geometry("A3","mini8")[:2]==(105000,148500))
    expect("A3 booklet logical pages are exactly A4 portrait",lambda:page_geometry("A3","booklet")[:2]==(210000,297000))
    expect("A4 mini slit runs exactly from 74.25 to 222.75 mm",lambda:mini_guides("A4")["slit"]=={"from":{"xUm":74250,"yUm":105000},"to":{"xUm":222750,"yUm":105000}})
    expect("A3 mini slit runs exactly from 105 to 315 mm",lambda:mini_guides("A3")["slit"]=={"from":{"xUm":105000,"yUm":148500},"to":{"xUm":315000,"yUm":148500}})
    expect("Mini vertical folds divide physical paper into four panels",lambda:all(mini_guides(paper)["verticalFolds"]==[PAPERS[paper][0]*i//4 for i in (1,2,3)] for paper in PAPERS))
    expect("Physical-unit point conversion stays exact until rendering",lambda:Fraction(25400)*Fraction(9,3175)==72 and Fraction(210000)*Fraction(9,3175)==Fraction(75600,127))
    mini=impose("A4","mini8",8)[0]
    expect("Mini8 normative order and rotations are exact",lambda:[(p["pageNumber"],p["rotation"]) for p in mini["panels"]]==[(7,180),(6,180),(5,180),(4,180),(8,0),(1,0),(2,0),(3,0)])
    expect("Eight-page booklet front/back nesting matches independent expected vector",lambda:[[p["pageNumber"] for p in s["panels"]] for s in impose("A4","booklet",8)]==[[8,1],[2,7],[6,3],[4,5]])
    expect("Hardware inset intersects panel margin before rotation",lambda:safe_panel_box(mini,mini["panels"][0],5000,4000)=={"xUm":4000,"yUm":4000,"widthUm":65250,"heightUm":96000})
    crop={"xMillionths":0,"yMillionths":0,"widthMillionths":1000000,"heightMillionths":1000000}
    expect("Full image crop is accepted",lambda:validate_crop(crop))
    expect("Crop with right edge outside source is rejected",lambda:validate_crop(changed(crop,xMillionths=1)),True)
    expect("Crop with bottom edge outside source is rejected",lambda:validate_crop(changed(crop,yMillionths=1)),True)
    expect("Zero-area crop is rejected",lambda:validate_crop(changed(crop,widthMillionths=0)),True)
    expect("Image resolution uses source pixels and physical print size",lambda:effective_ppi_milli(600,600,crop,76200,76200)==200000)
    expect("Half-width crop halves resolution at unchanged print size",lambda:effective_ppi_milli(600,600,changed(crop,widthMillionths=500000),76200,76200)==100000)
    expect("200 PPI is normal and values below 200 warn",lambda:quality(200000)=="normal" and quality(199999)=="warning")
    expect("150 PPI warns and values below 150 require severe handling",lambda:quality(150000)=="warning" and quality(149999)=="severe")
    slot={"xUm":1000,"yUm":1000,"widthUm":100000,"heightUm":100000}
    paint={"xUm":1000,"yUm":26000,"widthUm":100000,"heightUm":50000}
    raster={"kind":"raster","occurrenceId":0,"assetHash":HASH,"slotBox":slot,"box":paint,"sourceCrop":crop,"rotation":0}
    expect("Contain preserves source aspect in a separate painted rectangle",lambda:validate_raster(raster,600,300))
    expect("Contain rejects distortion from filling a square slot",lambda:validate_raster(changed(raster,box=slot),600,300),True)
    expect("Unzoomed contain rejects a cropped source",lambda:validate_raster(changed(raster,sourceCrop=changed(crop,widthMillionths=500000)),600,300),True)
    expect("Cover fills the slot with a correctly matched retained source crop",lambda:validate_raster(changed(raster,box=slot,sourceCrop=changed(crop,xMillionths=250000,widthMillionths=500000)),600,300,"cover"))
    expect("Cover rejects letterboxed geometry",lambda:validate_raster(raster,600,300,"cover"),True)
    expect("Raster PPI uses painted dimensions rather than unused slot space",lambda:effective_ppi_milli(600,300,crop,paint["widthUm"],paint["heightUm"])==152400)
    expect("One-micrometre painted-dimension rounding is accepted",lambda:validate_raster(changed(raster,box=changed(paint,widthUm=99999)),600,300))
    expect("Material image aspect error is rejected",lambda:validate_raster(changed(raster,box=changed(paint,widthUm=90000)),600,300),True)
    rotated=changed(raster,rotation=90,box={"xUm":26000,"yUm":1000,"widthUm":50000,"heightUm":100000})
    expect("Quarter-turn image retains correct painted aspect and resolution",lambda:validate_raster(rotated,600,300) and effective_ppi_milli(600,300,crop,50000,100000,90)==152400)
    warning=warning_id(value,paint)
    acknowledged=changed(value,acknowledgedWarnings=[warning])
    expect("Returned warning hash can be placed in the portable recipe",lambda:validate_recipe(acknowledged))
    expect("Warning identifier survives acknowledgment-only recipe changes",lambda:warning_id(acknowledged,paint)==warning)
    expect("Full recipe digest still records the acknowledgment",lambda:reference.digest("manifest:print-recipe:1",acknowledged)!=digest)
    expect("Changed printed dimensions invalidate warning acknowledgment",lambda:warning_id(value,changed(paint,widthUm=99999))!=warning)
    expect("Changed crop settings invalidate warning acknowledgment",lambda:warning_id(changed(value,imagePlacements=[placement]),paint)!=warning)
    expect("Changed source edition invalidates warning acknowledgment",lambda:warning_id(changed(value,editionHash=OTHER_HASH),paint)!=warning)
    expect("Warning context cannot contain acknowledgment-dependent layout digest",lambda:validate("print","WarningContext",changed(warning_context(value,paint),layoutDigest=HASH)),True)
    diagnostic={"code":"LOW_IMAGE_PPI","message":"Source image is below the print threshold.","severity":"warning","fieldPath":None,"occurrenceId":0,"warningId":warning,"requiresAcknowledgement":True,"acknowledged":False}
    expect("Acknowledgment-required diagnostic exposes a stable warning ID",lambda:validate("print","Diagnostic",diagnostic))
    expect("Acknowledgment-required diagnostic rejects null warning ID",lambda:validate("print","Diagnostic",changed(diagnostic,warningId=None)),True)
    frozen=plan()
    expect("Typed frozen fixture plan resolves all schema references",lambda:validate_plan(frozen))
    expect("Plan rejects job UUIDs in deterministic data",lambda:validate_plan(changed(frozen,printJobId=UUID)),True)
    expect("Plan rejects runtime timing in deterministic data",lambda:validate_plan(changed(frozen,elapsedMs=10)),True)
    expect("Plan rejects opaque markup commands",lambda:validate_plan(changed(frozen,pages=[changed(frozen["pages"][0],commands=[{"kind":"html","html":"<script>1</script>"}])]+frozen["pages"][1:])),True)
    expect("Plan rejects unpinned font use",lambda:validate_plan(changed(frozen,fonts=[{"fontId":"other","digest":OTHER_HASH,"faceIndex":0}])),True)
    expect("Glyph runs reject unresolved faces within a shared font file",lambda:validate_plan(changed(frozen,fonts=[{"fontId":"other-face","digest":HASH,"faceIndex":1}])),True)
    expect("Glyph run requires an explicit font face index",lambda:validate("print","GlyphRun",{key:item for key,item in glyph_run().items() if key!="faceIndex"}),True)
    expect("Two faces of the same font file remain separately selectable",lambda:validate_plan(changed(frozen,fonts=frozen["fonts"]+[{"fontId":"second-face","digest":HASH,"faceIndex":1}])))
    expect("Plan rejects incomplete declared source coverage",lambda:validate_plan(changed(frozen,coverage=changed(frozen["coverage"],coveredUtf16Units=0))),True)
    expect("Plan rejects wrong logical page geometry",lambda:validate_plan(changed(frozen,pages=[changed(frozen["pages"][0],widthUm=74251)]+frozen["pages"][1:])),True)
    layout_digest=reference.digest("manifest:print-plan:1",frozen)
    expect("Layout digest is repeatable over exact typed plan",lambda:layout_digest==reference.digest("manifest:print-plan:1",copy.deepcopy(frozen)))
    expect("Font-bundle version changes layout commitment",lambda:layout_digest!=reference.digest("manifest:print-plan:1",changed(frozen,fontBundleDigest=OTHER_HASH)))
    expect("Typesetter version changes layout commitment",lambda:layout_digest!=reference.digest("manifest:print-plan:1",changed(frozen,engineVersion="fixture-integer-layout/2")))
    request={"apiVersion":1,"operation":"print.prepare","requestId":UUID,"params":{"source":{"sessionId":UUID,"snapshotHash":SNAPSHOT_HASH,"editionHash":EDITION_HASH},"recipe":value}}
    expect("Print prepare envelope resolves cross-schema recipe and source",lambda:validate("api","print_prepare_Request",request))
    expect("Print prepare rejects a draft source field",lambda:validate("api","print_prepare_Request",changed(request,params=changed(request["params"],draftId=UUID))),True)
    expect("Print preview accepts a four-item window",lambda:validate("api","print_preview_Params",{"printJobId":UUID,"view":"imposed","offset":0,"limit":4}))
    expect("Print preview rejects more than four items",lambda:validate("api","print_preview_Params",{"printJobId":UUID,"view":"imposed","offset":0,"limit":5}),True)
    expect("Native print result admits unknown dialog outcome",lambda:validate("api","print_open_Data",{"dialogRequested":True,"outcome":"unknown"}))
    expect("Native print result cannot claim a printed sheet",lambda:validate("api","print_open_Data",{"dialogRequested":True,"outcome":"printed"}),True)
    expect("Native print result cannot claim dialogOpened",lambda:validate("api","print_open_Data",{"dialogOpened":True,"outcome":"unknown"}),True)
    for fmt in ("mini8","booklet"):
        expect(f"Physical reading output rejects {fmt} jobs",lambda fmt=fmt:require_physical_view(fmt,"reading"),True)
        expect(f"Imposed physical output accepts {fmt} jobs",lambda fmt=fmt:require_physical_view(fmt,"imposed"))
    expect("Physical reading output accepts a separately composed reading job",lambda:require_physical_view("reading","reading"))
    expect("Reading-order preview remains available for folded jobs",lambda:validate("api","print_preview_Params",{"printJobId":UUID,"view":"reading","offset":0,"limit":4}))
    physical_error={"code":"INVALID_ARGUMENT","message":"Prepare and preview a reading-format job.","retryable":False,"fieldPath":"view","diagnosticCode":"READING_FORMAT_REQUIRED","resolution":"prepare-reading-format","limitDetails":None}
    expect("Physical reading-format failure has the exact structured diagnostic",lambda:validate("api","Error",physical_error))
    optional=plotter_recipe()
    expect("Multicolor plotter accepts explicit two-pen palette and order",lambda:validate_plotter(optional))
    expect("Ordered dithering is an explicit alternative",lambda:validate_plotter(changed(optional,algorithm="ordered")))
    expect("Hatch marks are an explicit alternative",lambda:validate_plotter(changed(optional,mark="hatch")))
    expect("Plotter rejects more than eight pens",lambda:validate_plotter(changed(optional,pens=[{"penId":i,"label":f"Pen {i}","color":"#000000","widthUm":300} for i in range(1,10)],penOrder=list(range(1,10)))),True)
    expect("Plotter rejects duplicate pen identifiers",lambda:validate_plotter(changed(optional,pens=[optional["pens"][0],optional["pens"][0]],penOrder=[1])),True)
    expect("Plotter rejects missing pen-order entries",lambda:validate_plotter(changed(optional,penOrder=[1])),True)
    expect("Plotter rejects duplicate pen-order entries",lambda:validate_plotter(changed(optional,penOrder=[1,1,2])),True)
    expect("Plotter rejects pen colors outside canonical RGB syntax",lambda:validate_plotter(changed(optional,pens=[changed(optional["pens"][0],color="red")],penOrder=[1])),True)
    expect("Plotter rejects cells narrower than a selected physical pen",lambda:validate_plotter(changed(optional,cellPitchUm=499)),True)
    expect("Plotter accepts cells exactly as wide as the widest pen",lambda:validate_plotter(changed(optional,cellPitchUm=500)))
    expect("Plotter rejects mark lengths below 100 micrometres",lambda:validate_plotter(changed(optional,minimumMarkLengthUm=99)),True)
    expect("Plotter rejects maximum coverage above one",lambda:validate_plotter(changed(optional,maximumCoverageMillionths=1000001)),True)
    expect("Plotter simplification tolerance must be smaller than selected pens",lambda:validate_plotter(changed(optional,simplifyToleranceUm=300)),True)
    expect("Single-line treatment requires a pinned font",lambda:validate_plotter(changed(optional,textTreatment={"mode":"singleLine","fontDigest":None,"fill":"none"})),True)
    expect("Single-line treatment accepts a pinned font",lambda:validate_plotter(changed(optional,textTreatment={"mode":"singleLine","fontDigest":HASH,"fill":"none"})))
    expect("Image conversion settings are explicit and bounded",lambda:validate_plotter(changed(optional,imageSettings=[{"occurrenceId":0,"enabled":True,"brightnessMillionths":1200000,"contrastMillionths":800000,"invert":True}])))
    expect("Image brightness above the bound is rejected",lambda:validate_plotter(changed(optional,imageSettings=[{"occurrenceId":0,"enabled":True,"brightnessMillionths":2000001,"contrastMillionths":1000000,"invert":False}])),True)
    expect("Zero-speed duration models are rejected",lambda:validate_plotter(changed(optional,speedModel=changed(optional["speedModel"],drawUmPerSecond=0))),True)
    stipple={"kind":"stipple","markId":0,"penId":1,"from":{"xUm":1000,"yUm":1000},"to":{"xUm":1100,"yUm":1000}}
    expect("Stipple is a nonzero 100-micrometre stroke",lambda:validate_stipple(stipple))
    expect("Zero-length stipple is rejected",lambda:validate_stipple(changed(stipple,to=stipple["from"])),True)
    expect("Point-marker stipple contract is rejected",lambda:validate_stipple({"kind":"stipple","markId":0,"penId":1,"at":{"xUm":1000,"yUm":1000},"diameterUm":300}),True)
    expect("Plotter rejects arbitrary image imports",lambda:validate_plotter(changed(optional,imageUrl="https://example.invalid/image.png")),True)
    expect("Plotter rejects device command strings",lambda:validate_plotter(changed(optional,hpgl="IN;")),True)
    expect("Plotter request is a separate extension envelope",lambda:validate("print-export","plotter_prepare_Request",{"apiVersion":1,"operation":"plotter.prepare","requestId":UUID,"params":{"printJobId":UUID,"recipe":optional}}))
    expect("Plotter view is committed inside its portable recipe",lambda:reference.digest("manifest:plotter-recipe:1",optional)!=reference.digest("manifest:plotter-recipe:1",changed(optional,view="reading")))
    expect("Plotter rejects a competing view outside the committed recipe",lambda:validate("print-export","plotter_prepare_Params",{"printJobId":UUID,"view":"reading","recipe":optional}),True)
    expect("Plotter recipe requires its physical view",lambda:validate_plotter({key:item for key,item in optional.items() if key!="view"}),True)
    for name,limit in (("PdfFile",EXPORT["pdfBytes"]),("SvgFile",EXPORT["svgTotalBytes"])):
        props=SCHEMAS[BASE+"print-export.schema.json"]["$defs"][name]["properties"]
        expect(f"{name} decoded byte cap matches export policy",lambda props=props,limit=limit:props["byteLength"]["maximum"]==limit)
        expect(f"{name} encoded byte cap matches Base64url arithmetic",lambda props=props,limit=limit:props["bytes"]["maxLength"]==(limit*4+2)//3)
    core=json.loads((ROOT/"operations.json").read_text())["operations"]
    extension=json.loads((ROOT/"print-export.operations.json").read_text())
    core_names={op["name"] for op in core}
    ext_names={op["name"] for op in extension["operations"]}
    expect("Exactly four print core operations exist",lambda:core_names & {"print.prepare","print.preview","print.proof","print.open"}=={"print.prepare","print.preview","print.proof","print.open"})
    expect("Optional PDF/plotter operations are absent from core catalog",lambda:core_names.isdisjoint(ext_names))
    expect("Optional export catalog is explicitly disabled by default",lambda:extension["status"]=="stretch" and extension["defaultEnabled"] is False)
    expect("All optional operations have explicit capability gates",lambda:all(op.get("requiresCapability") in {"print-pdf/1","print-plotter/1"} for op in extension["operations"]))
    open_op=next(op for op in core if op["name"]=="print.open")
    expect("Native print is gesture gated on browser surfaces",lambda:open_op["requiresUserGesture"] and set(open_op["surfaces"])=={"studio","reader"})
    print_ops=[op for op in core if op["name"].startswith("print.")]+extension["operations"]
    expect("Print operations require neither passkeys nor persistent mutation",lambda:all(not op["requiresPasskey"] and not op["persistentMutation"] for op in print_ops))
    expect("Print schema is not included in public protocol records",lambda:"print.schema.json" not in json.dumps(SCHEMAS[BASE+"protocol.schema.json"]))
    expect("Print schema is not silently added to current backup formats",lambda:"print.schema.json" not in json.dumps(SCHEMAS[BASE+"local-data.schema.json"]))
    paths=[ROOT/"schemas/print.schema.json",ROOT/"schemas/print-export.schema.json",ROOT/"operations.json",ROOT/"print-export.operations.json",ROOT/"policy.json",Path(__file__)]
    artifacts=[{"path":str(path.relative_to(ROOT)),"sha256":hashlib.sha256(path.read_bytes()).hexdigest(),"bytes":path.stat().st_size} for path in paths]
    passed=sum(result["status"]=="passed" for result in results)
    return {"kind":"print-contract-and-geometry","status":"passed" if passed==len(results) else "failed",
            "checks":len(results),"passed":passed,"failed":len(results)-passed,"recipeDigest":digest,
            "fixtureLayoutDigest":layout_digest,"artifacts":artifacts,"results":results,
            "applicationQAExecuted":False,"fontShapingValidated":False,"browserPrintingValidated":False,
            "physicalPrintingValidated":False,"pdfExportImplemented":False,"plotterExportImplemented":False,
            "scope":"Schemas, selected semantic constraints, canonical local digests and independent integer A4/A3 imposition/crop/PPI math only. Source text in the synthetic plan is not a typesetting result. No browser, physical printer, font shaper, asset decoder, PDF/SVG exporter, dither engine or application implementation is exercised."}


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--report",type=Path,default=ROOT/"print-contract-validation.json")
    args=parser.parse_args()
    report=check()
    args.report.write_text(json.dumps(report,indent=2)+"\n")
    print(json.dumps({key:report[key] for key in ("kind","status","checks","passed","failed","applicationQAExecuted","physicalPrintingValidated","pdfExportImplemented","plotterExportImplemented")},indent=2))
    if report["failed"]:
        print(json.dumps([result for result in report["results"] if result["status"]!="passed"],indent=2))
    return 0 if report["status"]=="passed" else 1


if __name__=="__main__":
    try:
        sys.exit(main())
    except (OSError,ValueError) as exc:
        print(json.dumps({"kind":"print-contract-and-geometry","status":"failed","error":str(exc),"applicationQAExecuted":False},indent=2))
        sys.exit(1)
