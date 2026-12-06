import { CivilizationArtifactSchema, CivilizationSourceSchema, PlanetarySdiSchema, type CivilizationArtifact } from '../contracts/civilization.ts';
import type { SourceSnapshot } from '../engine/comparator.ts';
import { gitBlobSha, sha256Hex } from '../engine/git-objects.ts';
import { ALLOWED_MODES, MAX_BLOB_BYTES } from '../engine/scope.ts';
import { readPath } from './snapshot.ts';

const nationalPath = /^data\/asthortera\/([a-z0-9-]+)-civilization-v[\d.]+\.json$/;
const planetaryPath = 'data/asthortera/planetary-sdi.json';

export async function readCivilization(production: SourceSnapshot) {
  if (production.identity.side !== 'production') throw new Error('Civilization data requires the production source snapshot');
  async function source(path: string) {
    const entry = production.entries.get(path);
    if (!entry || entry.type !== 'blob' || !ALLOWED_MODES.has(entry.mode) || entry.size > MAX_BLOB_BYTES) {
      throw new Error(`Civilization source is not a supported regular file: ${path}`);
    }
    const bytes = await readPath(production, path);
    if (!bytes || bytes.byteLength > MAX_BLOB_BYTES || gitBlobSha(bytes) !== entry.sha) {
      throw new Error(`Civilization source failed blob verification: ${path}`);
    }
    return { path, blob_sha: entry.sha, value: JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)) as unknown };
  }
  const countries = [];
  const identities = new Set<string>();
  for (const path of [...production.entries.keys()].sort()) {
    const match = nationalPath.exec(path);
    if (!match) continue;
    const { value, ...location } = await source(path);
    const dataset = CivilizationSourceSchema.parse(value);
    if (dataset.country_id !== match[1] || identities.has(dataset.country_id)) throw new Error(`Conflicting civilization source: ${path}`);
    identities.add(dataset.country_id);
    countries.push({ ...location, dataset });
  }
  const planet = production.entries.has(planetaryPath) ? await source(planetaryPath) : null;
  return CivilizationArtifactSchema.parse({
    schema_version: 'reltroner-civilization-artifact.v1',
    source: { repository: production.identity.repository, commit_sha: production.identity.commit_sha },
    countries, planetary_sdi: planet ? { path: planet.path, blob_sha: planet.blob_sha, ledger: PlanetarySdiSchema.parse(planet.value) } : null,
  });
}

/** Qualify the immutable source pair while keeping Studio as the only data authority. */
export async function verifyCivilizationMirrors(artifact: CivilizationArtifact, remodeling: SourceSnapshot) {
  if (remodeling.identity.side !== 'remodeling') throw new Error('Civilization mirror verification requires the Remodeling snapshot');
  if (!artifact.planetary_sdi || artifact.countries.length === 0) {
    throw new Error('The pinned Studio revision must contain both national civilization and planetary SDI ledgers');
  }
  return Promise.all([...artifact.countries, artifact.planetary_sdi].map(async ({ path, blob_sha }) => {
    const entry = remodeling.entries.get(path);
    if (!entry || entry.type !== 'blob' || !ALLOWED_MODES.has(entry.mode) || entry.sha !== blob_sha || entry.size > MAX_BLOB_BYTES) {
      throw new Error(`The pinned Remodeling revision lacks the matching Studio civilization blob: ${path}`);
    }
    const bytes = await readPath(remodeling, path);
    if (!bytes || bytes.byteLength > MAX_BLOB_BYTES || gitBlobSha(bytes) !== blob_sha) {
      throw new Error(`The Remodeling civilization mirror failed blob verification: ${path}`);
    }
    return { path, blob_sha, sha256: sha256Hex(bytes) };
  }));
}
