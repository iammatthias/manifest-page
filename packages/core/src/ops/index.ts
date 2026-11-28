/**
 * Every domain the author service registers. Adding a domain is one import and one entry here;
 * see packages/core/README.md.
 */
import { assetOperations } from './asset';
import { bundleOperations } from './bundle';
import { credentialOperations } from './credential';
import { draftOperations } from './draft';
import { editionOperations } from './edition';
import { projectOperations } from './project';
import { publicationOperations } from './publication';
import { publisherOperations } from './publisher';
import { systemOperations } from './system';

export const DOMAINS = [publisherOperations, publicationOperations, draftOperations, editionOperations, bundleOperations, systemOperations, projectOperations, credentialOperations, assetOperations] as const;
