from pathlib import Path
import json

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / 'schemas'
OUT.mkdir(exist_ok=True)
BASE = 'https://manifest.page/schemas/v1/'
MAX = 9007199254740991

def obj(props, required=None):
    return {'type':'object','properties':props,'required':list(props) if required is None else required,'additionalProperties':False}

def arr(items, maximum=4096, minimum=0):
    return {'type':'array','items':items,'minItems':minimum,'maxItems':maximum}

def text(maximum=160, minimum=0):
    return {'type':'string','minLength':minimum,'maxLength':maximum}

def integer(minimum=0, maximum=MAX):
    return {'type':'integer','minimum':minimum,'maximum':maximum}

def enum(*values):
    return {'enum':list(values)}

def nullable(schema):
    return {'anyOf':[schema,{'type':'null'}]}

def local(name):
    return {'$ref':'#/$defs/'+name}

def protocol(name):
    return {'$ref':BASE+'protocol.schema.json#/$defs/'+name}

def data(name):
    return {'$ref':BASE+'local-data.schema.json#/$defs/'+name}

def print_ref(name):
    return {'$ref':BASE+'print.schema.json#/$defs/'+name}

def binary(limit):
    return {'type':'string','pattern':'^[A-Za-z0-9_-]*$','maxLength':(limit*4+2)//3,'description':'Unpadded canonical Base64url; decoded byte bound is enforced separately.'}

UUID = {'type':'string','pattern':'^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'}
H = protocol('Hash')
T = protocol('Timestamp')
B = {'type':'boolean'}
REV = integer()
fmt = enum('url','file')

defs = {}
defs['LocalId'] = UUID
defs['Preferences'] = obj({'textScale':integer(80,200),'colorMode':enum('publication','light','dark'),'contrast':enum('normal','high')})
defs['ProjectMetadata'] = obj({'id':UUID,'label':text(),'revision':REV,'createdAt':T,'updatedAt':T,'selectedSnapshotHash':nullable(H)})
defs['CollectionMetadata'] = obj({'label':text(),'revision':REV,'preferencesRevision':REV})
defs['CredentialLabel'] = obj({'keyId':H,'label':text(),'transports':arr(enum('usb','nfc','ble','internal','hybrid'),5)})
defs['LocalPublisher'] = obj({'publisherId':H,'publisherHash':H,'displayLabel':text(),'userHandle':H,'selectedAuthorityHash':H,'credentials':arr(local('CredentialLabel'),256)})
defs['LocalPublication'] = obj({'publicationId':H,'seed':H,'settingsRevision':REV,'title':text(160,1),'description':text(1024),'branding':protocol('Branding'),'rssEnabled':{'type':'boolean','default':False},'frozenPublicationHash':nullable(H),'head':nullable(H)})
defs['LocalPublication']['required'].remove('rssEnabled')
defs['LocalPublication']['$comment']='Existing local backup settings may omit rssEnabled and are interpreted as disabled without rewriting signed records. New or explicitly updated settings write the boolean.'
defs['CurrentLocalPublication']={'allOf':[local('LocalPublication'),{'required':['rssEnabled']}]}
defs['Draft'] = obj({'id':UUID,'publicationId':H,'title':text(),'markdown':text(1048576),'assetHashes':arr(H,3),'revision':REV,'createdAt':T,'updatedAt':T})
defs['HashedRecord'] = obj({'hash':H,'record':protocol('Record')})
defs['RecordProof'] = obj({'hash':H,'proof':protocol('InclusionProof')})
defs['StoredSnapshot'] = obj({'snapshot':protocol('Snapshot'),'authorization':protocol('WebAuthnProof'),'authorityChain':arr(protocol('AuthorityCertificate'),33,1),'recordProofs':arr(local('RecordProof'),512,1)})
defs['Receipt'] = obj({'requestId':UUID,'preparationId':H,'snapshotHash':H,'editionId':nullable(H),'outputFormat':fmt,'outputBytes':binary(2097152),'outputDigest':H,'selectedEditionId':nullable(H),'committedRevision':REV})
defs['CollectionItem'] = obj({'id':UUID,'snapshotHash':H,'selectedEditionId':nullable(H),'savedAt':T,'label':text()})
counts = obj({'records':integer(0,65536),'snapshots':integer(0,4096),'drafts':integer(0,4096),'publications':integer(0,1024),'items':integer(0,4096)})
project_names = ['metadata','publisher','publications','drafts','records','snapshots','authorityChains','receipts']
collection_names = ['metadata','records','snapshots','items','preferences']
defs['ProjectInventory'] = obj({'counts':counts,'componentHashes':obj({n:H for n in project_names})})
defs['CollectionInventory'] = obj({'counts':counts,'componentHashes':obj({n:H for n in collection_names})})
common = {'v':{'const':1},'createdAt':T,'records':arr(local('HashedRecord'),65536),'snapshots':arr(local('StoredSnapshot'),4096)}
defs['ProjectBackupBody'] = obj({**common,'kind':{'const':'project-backup'},'metadata':local('ProjectMetadata'),'publisher':nullable(local('LocalPublisher')),'publications':arr(local('LocalPublication'),1024),'drafts':arr(local('Draft'),4096),'authorityChains':arr(arr(protocol('AuthorityCertificate'),33,1),4096),'receipts':arr(local('Receipt'),4096),'inventory':local('ProjectInventory')})
defs['CollectionBackupBody'] = obj({**common,'kind':{'const':'collection-backup'},'metadata':local('CollectionMetadata'),'items':arr(local('CollectionItem'),4096),'preferences':local('Preferences'),'inventory':local('CollectionInventory')})
defs['ProjectBackup'] = obj({'body':local('ProjectBackupBody'),'checksum':H})
defs['CollectionBackup'] = obj({'body':local('CollectionBackupBody'),'checksum':H})
schema={'$schema':'https://json-schema.org/draft/2020-12/schema','$id':BASE+'local-data.schema.json','title':'Manifest local data and backups v1','$defs':defs,'oneOf':[local('ProjectBackup'),local('CollectionBackup')],'$comment':'Byte limits, canonical encoding, inventories, graph validity, signatures, reachability and revision semantics require DATA.md validation.'}
(OUT/'local-data.schema.json').write_text(json.dumps(schema,indent=2)+'\n')

draft_defs={}
draft_defs['DraftAsset']=obj({'hash':H,'record':protocol('Asset')})
draft_defs['DraftShare']=obj({'v':{'const':1},'kind':{'const':'draft'},'draft':{'const':True},'createdAt':T,'title':text(),'markdown':text(1048576),'publication':obj({'title':text(160,1),'description':text(1024),'branding':protocol('Branding')}),'assets':arr(local('DraftAsset'),3)})
draft_schema={'$schema':'https://json-schema.org/draft/2020-12/schema','$id':BASE+'draft.schema.json','title':'Manifest explicit unsigned draft transfer v1','$defs':draft_defs,'$ref':'#/$defs/DraftShare','$comment':'Unsigned source transfer. No publisher identity or verification. Byte, raster, asset-reference and content-preview rules are in DRAFTS.md.'}
(OUT/'draft.schema.json').write_text(json.dumps(draft_schema,indent=2)+'\n')

# Print is a local derivation of verified Edition content. These definitions do
# not enter the publication Record union, a signed snapshot, or either backup.
print_limits = {
    'recipeBytes':65536, 'planBytes':33554432, 'logicalPages':64,
    'bookletPages':32, 'previewPageLimit':4, 'previewRasterBytes':33554432,
    'layoutCandidates':64, 'glyphs':300000, 'imageOccurrences':256,
    'layoutDeadlineMs':15000, 'cancelAckMs':500,
}
export_limits = {
    'pdfBytes':20971520, 'svgTotalBytes':20971520, 'svgFiles':512,
    'pens':8, 'plotMarks':100000, 'plotSegments':500000,
    'plotSampleCells':1000000, 'plotDeadlineMs':30000,
}
build_policy=json.loads((ROOT/'policy.json').read_text())
print_limits.update(build_policy.get('print',{}))
export_limits.update(build_policy.get('printExport',{}))
color={'type':'string','pattern':'^#[0-9A-F]{6}$'}
rotation=enum(0,90,180,270)
coordinate=integer(0,420000)
dimension=integer(1,420000)
ratio=integer(0,1000000)
print_defs={}
p=print_defs
p['Source']=obj({'sessionId':nullable(UUID),'snapshotHash':H,'editionHash':H})
p['SourceBinding']=obj({'snapshotHash':H,'editionHash':H,'documentHash':H})
p['Rect']=obj({'xUm':coordinate,'yUm':coordinate,'widthUm':dimension,'heightUm':dimension})
p['Point']=obj({'xUm':coordinate,'yUm':coordinate})
p['CropRect']=obj({'xMillionths':ratio,'yMillionths':ratio,'widthMillionths':integer(1,1000000),'heightMillionths':integer(1,1000000)})
p['ImagePlacement']=obj({'occurrenceId':integer(0,print_limits['imageOccurrences']-1),'assetHash':H,'fit':enum('contain','cover'),'focalXMillionths':ratio,'focalYMillionths':ratio,'zoomMillionths':integer(1000000,4000000)})
p['PrintRecipe']=obj({
    'v':{'const':1},'kind':{'const':'print-recipe'},'editionHash':H,'documentHash':H,
    'paper':enum('A4','A3'),'format':enum('mini8','booklet','reading'),
    'style':enum('literary','dispatch','gallery'),
    'bodyMilliPt':integer(9000,24000),'lineHeightMillionths':integer(1200000,2000000),
    'sheetInsetUm':integer(0,30000),'panelMarginUm':integer(0,30000),
    'showPageNumbers':B,'showGuides':B,'includeColophon':B,
    'imagePlacements':arr(local('ImagePlacement'),print_limits['imageOccurrences']),
    'acknowledgedWarnings':{**arr(H,print_limits['imageOccurrences']),'uniqueItems':True},
})
p['PrintRecipe']['allOf']=[{'if':{'properties':{'format':{'enum':['booklet','reading']}}},'then':{'properties':{'bodyMilliPt':integer(10000,24000)}}}]
p['RecipeWarningProjection']=obj({key:value for key,value in p['PrintRecipe']['properties'].items() if key!='acknowledgedWarnings'})
p['RecipeWarningProjection']['allOf']=p['PrintRecipe']['allOf']
p['WarningContext']=obj({'sourceHash':H,'recipeProjection':local('RecipeWarningProjection'),'diagnosticCode':text(80,1),'sourceOccurrence':nullable(integer(0,print_limits['imageOccurrences']-1)),'affectedGeometry':nullable(local('Rect')),'fontBundleDigest':H,'engineVersion':text(80,1),'styleVersion':text(80,1)})
p['WarningContext']['$comment']='Hash canonical bytes with domain manifest:print-warning:1. sourceHash identifies the selected Edition. Exclude acknowledgment state, recipeDigest, layoutDigest, and all acknowledgment-dependent hashes. Include source, affected settings/geometry and resolved font/profile versions so relevant changes invalidate old acknowledgments.'
p['ProofSettings']=obj({'v':{'const':1},'kind':{'const':'print-proof-settings'},'paper':enum('A4','A3'),'format':enum('mini8','booklet','reading'),'logicalPages':integer(1,print_limits['logicalPages']),'sheetInsetUm':integer(0,30000),'panelMarginUm':integer(0,30000),'showGuides':B})
p['ProofSettings']['allOf']=[
    {'if':{'properties':{'format':{'const':'mini8'}}},'then':{'properties':{'logicalPages':{'const':8}}}},
    {'if':{'properties':{'format':{'const':'booklet'}}},'then':{'properties':{'logicalPages':{**integer(4,print_limits['bookletPages']),'multipleOf':4}}}},
]
p['SourceRange']=obj({'nodeIndex':integer(0,19999),'startUtf16':integer(0,262144),'endUtf16':integer(0,262144)})
p['FontRef']=obj({'fontId':text(80,1),'digest':H,'faceIndex':integer(0,31)})
p['Glyph']=obj({'glyphId':integer(0,65535),'xUm':coordinate,'yUm':coordinate,'advanceUm':coordinate,'clusterStartUtf16':integer(0,262144),'clusterEndUtf16':integer(0,262144)})
p['GlyphRun']=obj({'kind':{'const':'glyphRun'},'purpose':enum('content','folio','colophon','proof'),'sourceRange':nullable(local('SourceRange')),'text':text(262144),'fontDigest':H,'faceIndex':integer(0,31),'fontSizeMilliPt':integer(1000,144000),'direction':enum('ltr','rtl'),'color':color,'glyphs':arr(local('Glyph'),print_limits['glyphs'],1)})
p['GlyphRun']['allOf']=[{'if':{'properties':{'purpose':{'const':'content'}}},'then':{'properties':{'sourceRange':local('SourceRange')}},'else':{'properties':{'sourceRange':{'type':'null'}}}}]
p['RasterBox']=obj({'kind':{'const':'raster'},'occurrenceId':integer(0,print_limits['imageOccurrences']-1),'assetHash':H,'slotBox':local('Rect'),'box':local('Rect'),'sourceCrop':local('CropRect'),'rotation':rotation})
p['RasterBox']['$comment']='slotBox is the allocated slot; box is the actual painted image rectangle. The renderer maps sourceCrop into box without aspect distortion. Contain can letterbox within slotBox; a zoomed/clipped result records its actual retained crop. Cover fills slotBox. Retained pixel/painted-box aspect must agree within one micrometre of coordinate rounding per dimension. PPI uses box, never unused slot space.'
p['Rule']=obj({'kind':{'const':'rule'},'purpose':enum('content','fold','cut','trim','calibration'),'from':local('Point'),'to':local('Point'),'widthUm':integer(1,5000),'color':color})
p['DrawCommand']={'oneOf':[local('GlyphRun'),local('RasterBox'),local('Rule')]}
p['LogicalPage']=obj({'pageNumber':integer(1,print_limits['logicalPages']),'widthUm':dimension,'heightUm':dimension,'contentBox':local('Rect'),'blank':B,'commands':arr(local('DrawCommand'),print_limits['glyphs'])})
p['PanelPlacement']=obj({'pageNumber':integer(1,print_limits['logicalPages']),'box':local('Rect'),'rotation':rotation})
p['SheetSide']=obj({'sheetNumber':integer(1,print_limits['logicalPages']),'side':enum('front','back'),'widthUm':dimension,'heightUm':dimension,'panels':arr(local('PanelPlacement'),8,1),'guides':arr(local('Rule'),32)})
p['SourceCoverage']=obj({'textNodes':integer(0,20000),'sourceUtf16Units':integer(0,262144),'coveredUtf16Units':integer(0,262144),'imageOccurrences':integer(0,print_limits['imageOccurrences']),'coveredImageOccurrences':integer(0,print_limits['imageOccurrences']),'sourceRanges':arr(local('SourceRange'),print_limits['glyphs']),'imageOccurrenceIds':{**arr(integer(0,print_limits['imageOccurrences']-1),print_limits['imageOccurrences']),'uniqueItems':True}})
p['ImageMetric']=obj({'occurrenceId':integer(0,print_limits['imageOccurrences']-1),'assetHash':H,'sourceWidthPx':integer(1,1024),'sourceHeightPx':integer(1,1024),'crop':local('CropRect'),'printedWidthUm':dimension,'printedHeightUm':dimension,'effectivePpiMilli':integer(0,1000000000),'quality':enum('normal','warning','severe'),'acknowledged':B})
p['Metrics']=obj({'logicalPages':integer(1,print_limits['logicalPages']),'sheetSides':integer(1,print_limits['logicalPages']),'sheets':integer(1,print_limits['logicalPages']),'blankPages':integer(0,print_limits['logicalPages']),'glyphs':integer(0,print_limits['glyphs']),'imageOccurrences':integer(0,print_limits['imageOccurrences']),'layoutCandidates':integer(1,print_limits['layoutCandidates']),'planBytes':integer(1,print_limits['planBytes']),'previewRasterBytes':integer(0,print_limits['previewRasterBytes']),'minimumBodyMilliPt':integer(9000,24000),'missingGlyphs':integer(0,print_limits['glyphs']),'overflowItems':integer(0,print_limits['glyphs']),'imageMetrics':arr(local('ImageMetric'),print_limits['imageOccurrences'])})
p['Diagnostic']=obj({'code':text(80,1),'message':text(2048,1),'severity':enum('info','warning','error'),'fieldPath':nullable(text(512)),'occurrenceId':nullable(integer(0,print_limits['imageOccurrences']-1)),'warningId':nullable(H),'requiresAcknowledgement':B,'acknowledged':B})
p['Diagnostic']['allOf']=[{'if':{'properties':{'requiresAcknowledgement':{'const':True}}},'then':{'properties':{'warningId':H,'severity':{'const':'warning'}}}},{'if':{'properties':{'acknowledged':{'const':True}}},'then':{'properties':{'warningId':H}}}]
p['PrintPlan']=obj({'v':{'const':1},'kind':{'const':'print-plan'},'jobKind':enum('edition','proof'),'documentHash':nullable(H),'recipeDigest':H,'fontBundleDigest':H,'engineVersion':text(80,1),'styleVersion':text(80,1),'paper':enum('A4','A3'),'format':enum('mini8','booklet','reading'),'fonts':arr(local('FontRef'),32,1),'pages':arr(local('LogicalPage'),print_limits['logicalPages'],1),'sheetSides':arr(local('SheetSide'),print_limits['logicalPages'],1),'coverage':local('SourceCoverage')})
p['PrintPlan']['allOf']=[{'if':{'properties':{'jobKind':{'const':'edition'}}},'then':{'properties':{'documentHash':H}},'else':{'properties':{'documentHash':{'type':'null'}}}}]
p['Preparation']=obj({'printJobId':UUID,'kind':enum('edition','proof'),'state':enum('ready','blocked'),'source':nullable(local('SourceBinding')),'recipe':nullable(local('PrintRecipe')),'proofSettings':nullable(local('ProofSettings')),'recipeDigest':H,'layoutDigest':H,'fontBundleDigest':H,'engineVersion':text(80,1),'styleVersion':text(80,1),'metrics':local('Metrics'),'diagnostics':arr(local('Diagnostic'),1024)})
p['Preparation']['allOf']=[{'if':{'properties':{'kind':{'const':'edition'}}},'then':{'properties':{'source':local('SourceBinding'),'recipe':local('PrintRecipe'),'proofSettings':{'type':'null'}}},'else':{'properties':{'source':{'type':'null'},'recipe':{'type':'null'},'proofSettings':local('ProofSettings')}}}]
p['Preview']=obj({'printJobId':UUID,'layoutDigest':H,'view':enum('reading','imposed'),'offset':integer(0,print_limits['logicalPages']-1),'totalItems':integer(1,print_limits['logicalPages']),'pages':arr(local('LogicalPage'),print_limits['previewPageLimit']*8),'sheetSides':arr(local('SheetSide'),print_limits['previewPageLimit']),'fonts':arr(local('FontRef'),32,1),'assets':arr(protocol('Asset'),3)})
p['Preview']['allOf']=[{'if':{'properties':{'view':{'const':'reading'}}},'then':{'properties':{'pages':arr(local('LogicalPage'),print_limits['previewPageLimit']),'sheetSides':{'type':'array','maxItems':0}}},'else':{'properties':{'sheetSides':arr(local('SheetSide'),print_limits['previewPageLimit'],1)}}}]
print_schema={'$schema':'https://json-schema.org/draft/2020-12/schema','$id':BASE+'print.schema.json','title':'Manifest local print recipes and frozen plans v1','$defs':p,'$ref':'#/$defs/PrintRecipe','$comment':'Local derived data only. PRINT.md defines source binding, canonical digests, geometry, full content coverage, glyph shaping, aggregate limits, crop/PPI calculations and readiness. Paper and panel coordinates use integer micrometres; font sizes use milli-points; ratios use millionths. No publication signature or backup schema changes.'}
(OUT/'print.schema.json').write_text(json.dumps(print_schema,indent=2)+'\n')

a={}
a['LocalId']=UUID
a['Error']=obj({'code':enum('INVALID_ARGUMENT','UNSUPPORTED_VERSION','INVALID_ENCODING','SIZE_LIMIT','INVALID_PROOF','UNSAFE_CONTENT','MISSING_CONTENT','INVALID_CURSOR','STALE_REVISION','STALE_PREPARATION','REQUEST_CONFLICT','AUTHORITY_FORK','HISTORY_FORK','INTERACTION_REQUIRED','PASSKEY_CANCELLED','PASSKEY_UNAVAILABLE','CANCELLED','STORAGE_QUOTA','STORAGE_UNAVAILABLE','IMPORT_CONFLICT','PROCESSING_LIMIT','INTERNAL_ERROR'),'message':text(2048,1),'retryable':B,'fieldPath':nullable(text(512)),'diagnosticCode':nullable(text(80)),'resolution':nullable(text(160)),'limitDetails':nullable(obj({'resource':text(80,1),'measured':integer(),'allowed':integer(),'unit':enum('bytes','characters','pixels','nodes','levels','records','items','milliseconds')}))})
a['Diagnostic']=obj({'code':text(80,1),'message':text(2048,1),'fieldPath':nullable(text(512)),'severity':enum('info','warning','error')})
a['SignerCapabilities']=obj({'adapterId':nullable(text(128,1)),'adapterVersion':nullable(text(64,1)),'credentialProfile':nullable({'const':'webauthn-es256-v1'}),'credentialOwner':enum('human','agent','unspecified'),'approvalMode':enum('unattended','approval-required','unavailable'),'registrationAvailability':enum('available','interaction-required','unavailable','unverified'),'assertionAvailability':enum('available','interaction-required','unavailable','unverified'),'unattendedSupport':enum('supported','unsupported','unverified'),'evidenceStatus':enum('production-validated','unverified','test-only'),'executionContext':enum('studio-browser','mediated-studio-browser','unavailable')})
a['SignerCapabilities']['allOf']=[
    {'if':{'properties':{'adapterId':{'type':'null'}}},'then':{'properties':{'adapterVersion':{'type':'null'},'credentialProfile':{'type':'null'},'executionContext':{'const':'unavailable'}}}},
    {'if':{'properties':{'executionContext':{'const':'unavailable'}}},'then':{'properties':{'approvalMode':{'const':'unavailable'},'registrationAvailability':enum('unavailable','unverified'),'assertionAvailability':enum('unavailable','unverified')}}},
    {'if':{'properties':{'unattendedSupport':{'const':'supported'}}},'then':{'properties':{'credentialProfile':{'const':'webauthn-es256-v1'},'evidenceStatus':{'const':'production-validated'},'executionContext':enum('studio-browser','mediated-studio-browser')}}},
    {'if':{'anyOf':[{'properties':{'registrationAvailability':enum('available','interaction-required')}},{'properties':{'assertionAvailability':enum('available','interaction-required')}}]},'then':{'properties':{'adapterId':text(128,1),'adapterVersion':text(64,1),'credentialProfile':{'const':'webauthn-es256-v1'},'executionContext':enum('studio-browser','mediated-studio-browser'),'approvalMode':enum('unattended','approval-required')}}},
]
a['SignerCapabilities']['$comment']='Trusted runtime/provider configuration only; imported author data cannot set these fields. Ownership and approval policy are independent. Supported unattended operation requires production-provider evidence; test-only fixtures cannot establish it. Existing origin/RP, commitment, signature, UP and UV validation remains mandatory.'
a['Capabilities']=obj({'surface':enum('studio','reader','cli'),'persistentStorage':B,'webAuthn':B,'userVerification':enum('available','unavailable','unknown'),'offlineAssetsReady':B,'signer':local('SignerCapabilities'),'operations':arr(text(80,1),64)})
a['Capabilities']['allOf']=[{'if':{'properties':{'surface':{'const':'reader'}}},'then':{'properties':{'signer':{'allOf':[local('SignerCapabilities'),{'properties':{'executionContext':{'const':'unavailable'}}}]}}}}]
a['ProjectSummary']=obj({'projectId':UUID,'revision':REV,'label':text(),'publisherId':nullable(H),'selectedSnapshotHash':nullable(H),'publicationCount':integer(0,1024),'draftCount':integer(0,4096),'snapshotCount':integer(0,4096),'scopeDigest':H,'capabilities':local('Capabilities')})
a['DraftSummary']=obj({'id':UUID,'publicationId':H,'title':text(),'revision':REV,'updatedAt':T})
a['FileResult']=obj({'bytes':binary(41943040),'digest':H,'byteLength':integer(0,41943040),'filename':text(160,1),'revision':REV})
a['ImportConflict']=obj({'kind':enum('draft','settings','authority','history','id'),'localId':nullable(UUID),'identity':nullable(H),'message':text(1024,1)})
a['ImportSummary']=obj({'previewDigest':H,'destinationRevision':REV,'publisherIds':arr(H,4096),'counts':obj({'records':integer(0,65536),'snapshots':integer(0,4096),'drafts':integer(0,4096),'publications':integer(0,1024),'items':integer(0,4096)}),'conflicts':arr(local('ImportConflict'),4096),'diagnostics':arr(local('Diagnostic'),4096)})
a['ImportResult']={'oneOf':[obj({'mode':{'const':'preview'},'summary':local('ImportSummary')}),obj({'mode':{'const':'apply'},'summary':local('ImportSummary'),'projectId':nullable(UUID),'revision':REV,'importReceiptId':UUID})]}
a['ImportParams']=obj({'bytes':binary(41943040),'mode':enum('preview','apply'),'destinationProjectId':nullable(UUID),'expectedRevision':REV,'previewDigest':nullable(H),'strategy':enum('new','merge')})
a['ImportParams']['allOf']=[{'if':{'properties':{'mode':{'const':'apply'}}},'then':{'properties':{'previewDigest':H}}},{'if':{'properties':{'strategy':{'const':'merge'}}},'then':{'properties':{'destinationProjectId':UUID}}},{'if':{'properties':{'strategy':{'const':'new'}}},'then':{'properties':{'destinationProjectId':{'type':'null'},'expectedRevision':{'const':0}}}}]
a['AuthorityResult']=obj({'publisherId':H,'authorityHash':H,'epoch':integer(0,32),'projectRevision':REV,'authorityChain':arr(protocol('AuthorityCertificate'),33,1)})
a['DraftResult']=obj({'draft':data('Draft'),'projectRevision':REV,'diagnostics':arr(local('Diagnostic'),4096)})
a['AssetResult']=obj({'asset':protocol('Asset'),'hash':H,'sourceByteLength':integer(0,20971520),'outputByteLength':integer(0,16384),'qualityPercent':integer(1,100),'attempts':integer(1,12),'metadataRemoved':B,'diagnostics':arr(local('Diagnostic'),32)})
a['SelectionPublication']=obj({'publicationId':H,'editionIds':arr(H,2048),'contentEditionIds':arr(H,2048),'head':nullable(H)})
a['ShareSelection']=obj({'publications':arr(local('SelectionPublication'),64),'featuredEditionId':nullable(H),'newEdition':nullable(obj({'position':enum('first','last'),'featured':B})),'includeExistingSources':B})
a['FrozenPreview']=obj({'verification':{'const':'unsigned-preparation'},'snapshot':protocol('Snapshot'),'records':arr(data('HashedRecord'),512,1),'selectedEditionId':nullable(H)})
a['PreparationResult']=obj({'preparationId':H,'snapshotHash':H,'editionId':nullable(H),'manifestHash':H,'outputFormat':fmt,'estimatedUrlCharacters':integer(),'estimatedCompressedBytes':integer(),'canonicalBundleBytes':integer(),'requiresInteraction':{'const':True},'state':enum('ready','stale','committed'),'preview':local('FrozenPreview'),'diagnostics':arr(local('Diagnostic'),4096)})
a['PublishResult']=obj({'preparationId':H,'snapshotHash':H,'editionId':nullable(H),'manifestHash':H,'outputFormat':fmt,'url':nullable(text(32768,1)),'bundleBytes':binary(2097152),'compressedByteLength':integer(1,2097152),'urlCharacters':nullable(integer(1,32768)),'projectRevision':REV,'receiptId':UUID})
a['ShareInput']={'oneOf':[obj({'kind':{'const':'url'},'url':text(32768,1)}),obj({'kind':{'const':'file'},'bytes':binary(2097152)})]}
a['Availability']=obj({'editionId':H,'state':enum('included','local','missing'),'missingHashes':arr(H,512)})
a['InspectionResult']=obj({'valid':B,'sessionId':nullable(UUID),'snapshotHash':nullable(H),'publisherId':nullable(H),'manifestHash':nullable(H),'stages':obj({'structure':enum('passed','failed','not_run'),'cryptography':enum('passed','failed','not_run'),'authority':enum('passed','failed','not_run'),'contentPolicy':enum('passed','failed','not_run'),'continuity':enum('verified','unverified','conflict','not_run')}),'availability':arr(local('Availability'),2048),'diagnostics':arr(local('Diagnostic'),4096)})
a['CatalogItem']=obj({'kind':enum('publication','edition'),'identity':H,'publicationId':H,'title':text(160,1),'sequence':nullable(integer(1)),'createdAt':nullable(T),'availability':enum('included','local','missing','metadata')})
a['CatalogResult']=obj({'manifestHash':H,'items':arr(local('CatalogItem'),50),'nextCursor':nullable(text(4096)),'total':integer(0,2048)})
a['RenderModel']=obj({'snapshotHash':H,'editionHash':H,'publisherId':H,'publicationId':H,'title':text(160,1),'document':protocol('Document'),'assets':arr(protocol('Asset'),3),'branding':protocol('Branding'),'verification':local('InspectionResult')})
a['DraftShare']={'$ref':BASE+'draft.schema.json#/$defs/DraftShare'}
a['DraftShareInput']={'oneOf':[obj({'kind':{'const':'url'},'url':text(32768,1)}),obj({'kind':{'const':'file'},'bytes':binary(2097152)})]}
a['DraftInspection']=obj({'status':{'const':'unsigned-draft'},'digest':H,'share':local('DraftShare'),'preview':nullable(obj({'document':protocol('Document'),'assets':arr(protocol('Asset'),3),'branding':protocol('Branding')})),'diagnostics':arr(local('Diagnostic'),4096)})
operations=[]

def operation(name, params, output, *, surfaces=('studio',), mutation=False, gesture=False, signing=False):
    key=name.replace('.','_')
    a[key+'_Params']=params
    a[key+'_Data']=output
    a[key+'_Request']=obj({'apiVersion':{'const':1},'operation':{'const':name},'requestId':UUID,'params':local(key+'_Params')})
    a[key+'_Response']={'oneOf':[obj({'apiVersion':{'const':1},'operation':{'const':name},'requestId':UUID,'ok':{'const':True},'data':local(key+'_Data')}),obj({'apiVersion':{'const':1},'operation':{'const':name},'requestId':UUID,'ok':{'const':False},'error':local('Error')})]}
    operations.append({'name':name,'requestSchema':BASE+'api.schema.json#/$defs/'+key+'_Request','responseSchema':BASE+'api.schema.json#/$defs/'+key+'_Response','surfaces':list(surfaces),'persistentMutation':mutation,'requiresUserGesture':gesture and not signing,'requiresPasskey':signing,'interactionRequirement':'signer-policy' if signing else 'browser-activation' if gesture else 'none'})

policy=json.loads((ROOT/'policy.json').read_text())
operation('system.describe',obj({}),obj({'apiVersion':{'const':1},'protocolVersions':arr(integer(1),8,1),'policyVersion':{'const':'manifest-policy/1'},'limits':obj({k:{'const':v} for k,v in policy['limits'].items()}),'capabilities':local('Capabilities'),'operationCatalog':text(512,1),'schemaBase':{'const':BASE}}),surfaces=('studio','reader','cli'))
operation('project.create',obj({'label':text()}),local('ProjectSummary'),mutation=True)
operation('project.open',obj({'projectId':UUID}),local('ProjectSummary'))
operation('project.export',obj({'projectId':UUID,'expectedRevision':REV}),local('FileResult'),surfaces=('studio','cli'))
operation('project.import',local('ImportParams'),local('ImportResult'),mutation=True)
operation('publisher.create',obj({'projectId':UUID,'expectedRevision':REV,'displayLabel':text()}),obj({'publisher':protocol('Publisher'),'authority':local('AuthorityResult')}),mutation=True,gesture=True,signing=True)
operation('publisher.addCredential',obj({'projectId':UUID,'publisherId':H,'expectedRevision':REV,'expectedAuthorityHash':H,'label':text()}),local('AuthorityResult'),mutation=True,gesture=True,signing=True)
operation('publisher.retireCredential',obj({'projectId':UUID,'publisherId':H,'keyId':H,'expectedRevision':REV,'expectedAuthorityHash':H}),local('AuthorityResult'),mutation=True,gesture=True,signing=True)
publication_create_params=obj({'projectId':UUID,'expectedRevision':REV,'publisherId':H,'title':text(160,1),'description':text(1024),'branding':nullable(protocol('Branding')),'rssEnabled':{'type':'boolean','default':False}})
publication_create_params['required'].remove('rssEnabled')
operation('publication.create',publication_create_params,obj({'publication':data('CurrentLocalPublication'),'projectRevision':REV}),mutation=True)
operation('publication.update',obj({'projectId':UUID,'publicationId':H,'expectedRevision':REV,'title':text(160,1),'description':text(1024),'branding':protocol('Branding'),'rssEnabled':B}),obj({'publication':data('CurrentLocalPublication'),'projectRevision':REV}),mutation=True)
operation('draft.create',obj({'projectId':UUID,'publicationId':H,'expectedRevision':REV,'title':text(),'markdown':text(1048576)}),local('DraftResult'),mutation=True)
operation('draft.read',obj({'projectId':UUID,'draftId':UUID}),local('DraftResult'))
operation('draft.write',obj({'projectId':UUID,'draftId':UUID,'expectedRevision':REV,'title':text(),'markdown':text(1048576)}),local('DraftResult'),mutation=True)
operation('draft.delete',obj({'projectId':UUID,'draftId':UUID,'expectedRevision':REV}),obj({'deletedDraftId':UUID,'undoToken':UUID,'projectRevision':REV}),mutation=True)
operation('asset.optimize',obj({'bytes':binary(20971520),'declaredMediaType':enum('image/png','image/jpeg','image/webp'),'targetBytes':integer(256,16384),'preferredMediaType':enum('image/png','image/jpeg','image/webp')}),local('AssetResult'))
operation('asset.attach',obj({'projectId':UUID,'draftId':UUID,'expectedRevision':REV,'asset':protocol('Asset'),'alt':text(2048),'markdown':text(1048576)}),local('DraftResult'),mutation=True)
operation('asset.detach',obj({'projectId':UUID,'draftId':UUID,'expectedRevision':REV,'assetHash':H,'markdown':text(1048576)}),local('DraftResult'),mutation=True)
operation('edition.prepare',obj({'projectId':UUID,'draftId':UUID,'expectedRevision':REV,'selection':local('ShareSelection'),'includeSource':B,'outputFormat':fmt}),local('PreparationResult'))
for name in ('edition.publish','catalog.publish'):
    operation(name,obj({'projectId':UUID,'preparationId':H}),local('PublishResult'),mutation=True,gesture=True,signing=True)
operation('edition.discardPreparation',obj({'projectId':UUID,'preparationId':H}),obj({'discarded':B}),mutation=True)
operation('bundle.inspect',obj({'input':local('ShareInput'),'useLocalLibrary':B}),local('InspectionResult'),surfaces=('studio','reader','cli'))
operation('bundle.import',obj({'input':local('ShareInput'),'expectedRevision':REV}),obj({'item':data('CollectionItem'),'revision':REV,'inspection':local('InspectionResult')}),surfaces=('reader',),mutation=True)
operation('bundle.export',obj({'sessionId':nullable(UUID),'snapshotHash':H,'editionIds':arr(H,2048),'selectedEditionId':nullable(H),'outputFormat':fmt}),obj({'snapshotHash':H,'url':nullable(text(32768,1)),'bytes':binary(2097152),'digest':H,'byteLength':integer(1,2097152)}),surfaces=('studio','reader','cli'))
operation('catalog.list',obj({'sessionId':nullable(UUID),'manifestHash':H,'parentId':nullable(H),'cursor':nullable(text(4096)),'limit':integer(1,50),'search':text(256),'order':enum('signed','title','newest')}),local('CatalogResult'),surfaces=('studio','reader','cli'))
operation('reader.select',obj({'sessionId':nullable(UUID),'snapshotHash':H,'publicationId':H,'editionId':H}),local('RenderModel'),surfaces=('reader','cli'))
operation('library.remove',obj({'itemId':UUID,'expectedRevision':REV}),obj({'removed':B,'revision':REV,'reclaimedBytes':integer()}),surfaces=('reader',),mutation=True)
operation('project.delete',obj({'projectId':UUID,'expectedRevision':REV,'scopeDigest':H}),obj({'removed':B,'reclaimedBytes':integer()}),mutation=True)
operation('draft.restore',obj({'projectId':UUID,'undoToken':UUID}),local('DraftResult'),mutation=True)
operation('library.export',obj({'expectedRevision':REV,'itemIds':arr(UUID,4096,1)}),local('FileResult'),surfaces=('reader','cli'))
collection_import=obj({'bytes':binary(41943040),'mode':enum('preview','apply'),'expectedRevision':REV,'previewDigest':nullable(H)})
collection_import['allOf']=[{'if':{'properties':{'mode':{'const':'apply'}}},'then':{'properties':{'previewDigest':H}}}]
operation('library.import',collection_import,local('ImportResult'),surfaces=('reader',),mutation=True)
operation('reader.preferences',obj({'expectedRevision':REV,'preferences':data('Preferences')}),obj({'preferences':data('Preferences'),'revision':REV}),surfaces=('reader',),mutation=True)
operation('catalog.prepare',obj({'projectId':UUID,'expectedRevision':REV,'selection':local('ShareSelection'),'outputFormat':fmt}),local('PreparationResult'))
operation('project.selectBranch',obj({'projectId':UUID,'expectedRevision':REV,'branchKind':enum('authority','snapshot','edition'),'targetHash':H,'publicationId':nullable(H)}),obj({'selectedHash':H,'projectRevision':REV,'invalidatedPreparationIds':arr(H,4096)}),mutation=True)
operation('system.cancel',obj({'targetRequestId':UUID}),obj({'cancelled':B,'state':enum('cancelled','already_completed','commit_in_progress','not_found')}),surfaces=('studio','reader','cli'))
operation('project.list',obj({'cursor':nullable(text(4096)),'limit':integer(1,50)}),obj({'items':arr(local('ProjectSummary'),50),'revision':REV,'nextCursor':nullable(text(4096))}))
operation('publication.list',obj({'projectId':UUID,'cursor':nullable(text(4096)),'limit':integer(1,50)}),obj({'items':arr(data('LocalPublication'),50),'projectRevision':REV,'nextCursor':nullable(text(4096))}))
operation('draft.list',obj({'projectId':UUID,'publicationId':nullable(H),'cursor':nullable(text(4096)),'limit':integer(1,50)}),obj({'items':arr(local('DraftSummary'),50),'projectRevision':REV,'nextCursor':nullable(text(4096))}))
operation('library.list',obj({'cursor':nullable(text(4096)),'limit':integer(1,50),'search':text(256)}),obj({'items':arr(data('CollectionItem'),50),'revision':REV,'preferences':data('Preferences'),'preferencesRevision':REV,'nextCursor':nullable(text(4096))}),surfaces=('reader',))
operation('publisher.read',obj({'projectId':UUID}),obj({'publisher':nullable(data('LocalPublisher')),'selectedAuthorityChain':arr(protocol('AuthorityCertificate'),33),'projectRevision':REV}))
operation('preparation.read',obj({'projectId':UUID,'preparationId':H}),local('PreparationResult'))
operation('asset.read',obj({'projectId':UUID,'assetHash':H}),obj({'hash':H,'asset':protocol('Asset')}))
operation('draftShare.encode',obj({'share':local('DraftShare'),'outputFormat':fmt}),obj({'digest':H,'url':nullable(text(32768,1)),'bytes':binary(2097152),'byteLength':integer(1,2097152),'urlCharacters':nullable(integer(1,32768))}),surfaces=('studio','cli'))
operation('draftShare.inspect',obj({'input':local('DraftShareInput')}),local('DraftInspection'),surfaces=('studio','reader','cli'))
operation('draftShare.import',obj({'input':local('DraftShareInput'),'projectId':UUID,'publicationId':nullable(H),'expectedRevision':REV}),local('DraftResult'),mutation=True)
operation('print.prepare',obj({'source':print_ref('Source'),'recipe':print_ref('PrintRecipe')}),print_ref('Preparation'),surfaces=('studio','reader','cli'))
operation('print.preview',obj({'printJobId':UUID,'view':enum('reading','imposed'),'offset':integer(0,print_limits['logicalPages']-1),'limit':integer(1,print_limits['previewPageLimit'])}),print_ref('Preview'),surfaces=('studio','reader','cli'))
operation('print.proof',obj({'settings':print_ref('ProofSettings')}),print_ref('Preparation'),surfaces=('studio','reader','cli'))
operation('print.open',obj({'printJobId':UUID,'view':enum('reading','imposed')}),obj({'dialogRequested':{'const':True},'outcome':{'const':'unknown'}}),surfaces=('studio','reader'),gesture=True)
a['print_open_Params']['$comment']='Runtime requires a ready job and current acknowledgments. view:reading requires a reading-format job; mini8/booklet returns INVALID_ARGUMENT with diagnosticCode READING_FORMAT_REQUIRED. Reading-order preview of folded jobs remains allowed.'
schema={'$schema':'https://json-schema.org/draft/2020-12/schema','$id':BASE+'api.schema.json','title':'Manifest local SDK operation envelopes v1','$defs':a,'oneOf':[local(o['name'].replace('.','_')+'_Request') for o in operations],'$comment':'Each response schema is linked from operations.json. Byte limits and referential/preparation invariants are runtime checks, not schema-only checks.'}
(OUT/'api.schema.json').write_text(json.dumps(schema,indent=2)+'\n')
(ROOT/'operations.json').write_text(json.dumps({'apiVersion':1,'transport':'local-json-call','entrypoint':'window.manifest.call','operations':operations},indent=2)+'\n')

# Optional exports are discoverable extension contracts, not core release gates.
# Implementations advertise an operation only after its capability is enabled.
export_defs={}
x=export_defs
x['Error']={'$ref':BASE+'api.schema.json#/$defs/Error'}
x['PdfFile']=obj({'filename':text(160,1),'mediaType':{'const':'application/pdf'},'bytes':binary(export_limits['pdfBytes']),'byteLength':integer(1,export_limits['pdfBytes']),'digest':H,'source':nullable(print_ref('SourceBinding')),'recipeDigest':H,'layoutDigest':H,'fontBundleDigest':H,'engineVersion':text(80,1),'view':enum('reading','imposed'),'pageCount':integer(1,print_limits['logicalPages'])})
x['Pen']=obj({'penId':integer(1,export_limits['pens']),'label':text(80,1),'color':color,'widthUm':integer(100,1500)})
x['ImageDitherSettings']=obj({'occurrenceId':integer(0,print_limits['imageOccurrences']-1),'enabled':B,'brightnessMillionths':integer(0,2000000),'contrastMillionths':integer(0,2000000),'invert':B})
x['TextTreatment']=obj({'mode':enum('outlines','singleLine'),'fontDigest':nullable(H),'fill':enum('none','hatch')})
x['TextTreatment']['allOf']=[{'if':{'properties':{'mode':{'const':'singleLine'}}},'then':{'properties':{'fontDigest':H,'fill':{'const':'none'}}},'else':{'properties':{'fontDigest':{'type':'null'}}}}]
x['SpeedModel']=obj({'id':text(80,1),'drawUmPerSecond':integer(1,1000000),'travelUmPerSecond':integer(1,1000000),'liftMilliseconds':integer(0,60000),'penChangeMilliseconds':integer(0,3600000)})
x['PlotterRecipe']=obj({'v':{'const':1},'kind':{'const':'plotter-recipe'},'layoutDigest':H,'view':enum('reading','imposed'),'pens':arr(local('Pen'),export_limits['pens'],1),'penOrder':{**arr(integer(1,export_limits['pens']),export_limits['pens'],1),'uniqueItems':True},'paperColor':color,'algorithm':enum('ordered','floyd-steinberg-serpentine'),'mark':enum('hatch','stipple'),'cellPitchUm':integer(100,420000),'minimumMarkLengthUm':integer(100,420000),'maximumCoverageMillionths':ratio,'imageSettings':arr(local('ImageDitherSettings'),print_limits['imageOccurrences']),'textTreatment':local('TextTreatment'),'registrationMarks':B,'simplifyToleranceUm':integer(0,1499),'pathOrder':enum('source','nearest'),'allowReversal':B,'speedModel':local('SpeedModel')})
x['PlotterMetrics']=obj({'pages':integer(1,print_limits['logicalPages']),'pens':integer(1,export_limits['pens']),'marks':integer(0,export_limits['plotMarks']),'segments':integer(0,export_limits['plotSegments']),'sampleCells':integer(0,export_limits['plotSampleCells']),'originalTravelUm':integer(),'travelUm':integer(),'drawUm':integer(),'penLifts':integer(0,export_limits['plotMarks']),'colorChanges':integer(0,export_limits['svgFiles']),'estimatedDurationMilliseconds':integer(),'durationIsEstimate':{'const':True},'estimatedSvgBytes':integer(0,export_limits['svgTotalBytes'])})
x['PlotterPreparation']=obj({'plotterJobId':UUID,'printJobId':UUID,'layoutDigest':H,'view':enum('reading','imposed'),'recipeDigest':H,'plotDigest':H,'algorithmVersion':text(80,1),'recipe':local('PlotterRecipe'),'state':enum('ready','blocked'),'metrics':local('PlotterMetrics'),'diagnostics':arr(print_ref('Diagnostic'),1024)})
x['Polyline']=obj({'kind':{'const':'polyline'},'markId':integer(0,export_limits['plotMarks']-1),'penId':integer(1,export_limits['pens']),'points':arr(print_ref('Point'),export_limits['plotSegments']+1,2)})
x['Stipple']=obj({'kind':{'const':'stipple'},'markId':integer(0,export_limits['plotMarks']-1),'penId':integer(1,export_limits['pens']),'from':print_ref('Point'),'to':print_ref('Point')})
x['PlotMark']={'oneOf':[local('Polyline'),local('Stipple')]}
x['PlotterPage']=obj({'pageNumber':integer(1,print_limits['logicalPages']),'widthUm':dimension,'heightUm':dimension,'marks':arr(local('PlotMark'),export_limits['plotMarks'])})
x['PlotterPreview']=obj({'plotterJobId':UUID,'plotDigest':H,'view':enum('reading','imposed'),'offset':integer(0,print_limits['logicalPages']-1),'totalPages':integer(1,print_limits['logicalPages']),'pens':arr(local('Pen'),export_limits['pens'],1),'penOrder':{**arr(integer(1,export_limits['pens']),export_limits['pens'],1),'uniqueItems':True},'paperColor':color,'pages':arr(local('PlotterPage'),print_limits['previewPageLimit'])})
x['SvgFile']=obj({'filename':text(160,1),'mediaType':{'const':'image/svg+xml'},'bytes':binary(export_limits['svgTotalBytes']),'byteLength':integer(1,export_limits['svgTotalBytes']),'digest':H,'pageNumber':integer(1,print_limits['logicalPages']),'penId':nullable(integer(1,export_limits['pens']))})
x['SvgExport']=obj({'plotterJobId':UUID,'plotDigest':H,'source':nullable(print_ref('SourceBinding')),'layoutDigest':H,'view':enum('reading','imposed'),'recipe':local('PlotterRecipe'),'mode':enum('combined','perColor'),'files':arr(local('SvgFile'),export_limits['svgFiles'],1),'totalByteLength':integer(1,export_limits['svgTotalBytes'])})
extension_operations=[]
def extension_operation(name, params, output, capability):
    key=name.replace('.','_')
    x[key+'_Params']=params
    x[key+'_Data']=output
    x[key+'_Request']=obj({'apiVersion':{'const':1},'operation':{'const':name},'requestId':UUID,'params':local(key+'_Params')})
    x[key+'_Response']={'oneOf':[obj({'apiVersion':{'const':1},'operation':{'const':name},'requestId':UUID,'ok':{'const':True},'data':local(key+'_Data')}),obj({'apiVersion':{'const':1},'operation':{'const':name},'requestId':UUID,'ok':{'const':False},'error':local('Error')})]}
    extension_operations.append({'name':name,'requestSchema':BASE+'print-export.schema.json#/$defs/'+key+'_Request','responseSchema':BASE+'print-export.schema.json#/$defs/'+key+'_Response','surfaces':['studio','reader','cli'],'persistentMutation':False,'requiresUserGesture':False,'requiresPasskey':False,'interactionRequirement':'none','requiresCapability':capability})
extension_operation('print.exportPdf',obj({'printJobId':UUID,'view':enum('reading','imposed')}),local('PdfFile'),'print-pdf/1')
extension_operation('plotter.prepare',obj({'printJobId':UUID,'recipe':local('PlotterRecipe')}),local('PlotterPreparation'),'print-plotter/1')
extension_operation('plotter.preview',obj({'plotterJobId':UUID,'penIds':{**arr(integer(1,export_limits['pens']),export_limits['pens'],1),'uniqueItems':True},'offset':integer(0,print_limits['logicalPages']-1),'limit':integer(1,print_limits['previewPageLimit'])}),local('PlotterPreview'),'print-plotter/1')
extension_operation('plotter.exportSvg',obj({'plotterJobId':UUID,'mode':enum('combined','perColor')}),local('SvgExport'),'print-plotter/1')
x['print_exportPdf_Params']['$comment']='Every physical PDF page is the selected A4/A3 sheet. view:reading requires a reading-format job; mini8/booklet returns INVALID_ARGUMENT with diagnosticCode READING_FORMAT_REQUIRED. A caller must prepare and preview a reading-format job before a reading-order physical export.'
x['plotter_prepare_Params']['$comment']='recipe.view is committed by recipeDigest and the plot plan. Physical view:reading requires a reading-format print job; folded jobs return INVALID_ARGUMENT with diagnosticCode READING_FORMAT_REQUIRED. recipe.layoutDigest must match the selected immutable print job.'
export_schema={'$schema':'https://json-schema.org/draft/2020-12/schema','$id':BASE+'print-export.schema.json','title':'Manifest optional local PDF and multicolor plotter export contracts v1','$defs':x,'oneOf':[local(o['name'].replace('.','_')+'_Request') for o in extension_operations],'$comment':'Stretch scope, disabled unless the exact operation is advertised by system.describe.capabilities.operations. PRINT-EXPORT-EXTENSION.md defines extension acceptance. Aggregate byte, mark, segment and sampling bounds; pen uniqueness/order, pen-width spacing, deterministic quantization, dithering and path order require semantic validation. Exports are files only; device commands and control are outside scope.'}
(OUT/'print-export.schema.json').write_text(json.dumps(export_schema,indent=2)+'\n')
(ROOT/'print-export.operations.json').write_text(json.dumps({'apiVersion':1,'extensionVersion':'manifest-print-export/1','status':'stretch','defaultEnabled':False,'transport':'local-json-call','entrypoint':'window.manifest.call','discovery':'Advertise each operation in system.describe.capabilities.operations only when its extension is implemented, enabled and validated for the current surface.','operations':extension_operations},indent=2)+'\n')
print(json.dumps({'operations':len(operations),'extensionOperations':len(extension_operations),'localDefinitions':len(defs),'apiDefinitions':len(a),'printDefinitions':len(p),'printExportDefinitions':len(x)}))
