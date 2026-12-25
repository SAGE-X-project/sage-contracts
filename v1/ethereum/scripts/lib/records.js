// The records in deployments/. A run writes its record before each transaction and marks it complete at the end:
//
//   <network>-<kind>-<timestamp>.json  record of one run
//   <network>-latest.json              the latest complete record of kind "agentcard"
//   <network>-<kind>-latest.json       the latest complete record of another kind

import fs from 'fs';
import path from 'path';

import { PROJECT_ROOT } from './build.js';

export const DEPLOYMENTS_DIR = path.join(PROJECT_ROOT, 'deployments');

const recordFile = ({ network, kind, timestamp }) => `${network}-${kind}-${timestamp}.json`;
const latestFile = (id, kind) => (kind === 'agentcard' ? `${id}-latest.json` : `${id}-${kind}-latest.json`);

// Through a second file, so that an interrupted write cannot damage a record
function write(dir, name, record) {
  const file = path.join(dir, name);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(`${file}.tmp`, `${JSON.stringify(record, null, 2)}\n`, { flush: true });
  fs.renameSync(`${file}.tmp`, file);
  return `deployments/${name}`;
}

/** Writes a complete record under its time and as the latest one; returns the names of both files. */
export function saveRecord(record, dir = DEPLOYMENTS_DIR) {
  return [recordFile(record), latestFile(record.network, record.kind)].map((name) => write(dir, name, record));
}

/** The record of a run. The simulated network ends with the process, so nothing is written for it. */
export function createRecord({ network, source, dir, log }, kind) {
  const timestamp = Date.now();
  let record = {
    network: network.id,
    chainId: String(network.chainId),
    kind,
    complete: false,
    timestamp,
    deployedAt: new Date(timestamp).toISOString(),
    source,
    contracts: {}
  };
  const update = (change) => {
    record = { ...record, ...change };
    if (!network.inProcess) write(dir, recordFile(record), record);
  };
  return {
    current: () => record,
    update,
    updateContract(name, change) {
      if (!network.inProcess && Object.keys(record.contracts).length === 0) {
        log(`    Record: deployments/${recordFile(record)}, incomplete until the end`);
      }
      update({ contracts: { ...record.contracts, [name]: { ...record.contracts[name], ...change } } });
    },
    finish() {
      record = { ...record, complete: true };
      if (!network.inProcess) log(`\n Saved: ${saveRecord(record, dir).join(', ')}`);
      return record;
    }
  };
}

/** The records of runs that did not finish, by file name. */
export function incompleteRecords(network, dir = DEPLOYMENTS_DIR) {
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((file) => file.startsWith(`${network.id}-`) && file.endsWith('.json'))
    .map((file) => ({ file, record: JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8')) }))
    .filter(({ record }) => record.complete === false);
}

/** Fails if an earlier run did not finish, and says what it has sent. */
export function requireNoIncompleteRecord(network, dir) {
  const found = incompleteRecords(network, dir);
  if (found.length === 0) return;
  const lines = found.flatMap(({ file, record }) => [
    `deployments/${file}`,
    ...Object.entries(record.contracts).map(
      ([name, { address, deployer, nonce, transactionHash }]) =>
        `  ${name}: ${address}, sender ${deployer}, nonce ${nonce}, transaction ${transactionHash ?? 'not known'}`
    ),
    ...Object.entries(record.owners ?? {}).map(
      ([name, { owner, pendingOwner }]) => `  ${name}: owner ${owner}, pending owner ${pendingOwner}`
    )
  ]);
  throw new Error(
    `An earlier deployment to "${network.name}" did not finish:\n${lines.join('\n')}\n` +
      'Look these addresses up on the chain, then move the file out of deployments/ to start a new deployment'
  );
}

/** The latest complete AgentCard record of a network. */
export function loadRecord(network, { dir = DEPLOYMENTS_DIR, log = console.log } = {}) {
  const name = latestFile(network.id, 'agentcard');
  const file = path.join(dir, name);
  const unfinished = incompleteRecords(network, dir).filter(({ record }) => record.kind === 'agentcard');
  const names = (list) => list.map((entry) => entry.file).join(', ');
  if (!fs.existsSync(file)) {
    throw new Error(
      unfinished.length > 0
        ? `${name} not found. The deployment of ${names(unfinished)} did not finish`
        : `${name} not found; deploy first with --network ${network.name}`
    );
  }
  const record = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (record.complete !== true) throw new Error(`${name} is not the record of a complete deployment`);
  const newer = unfinished.filter((entry) => entry.record.timestamp > record.timestamp);
  if (newer.length > 0) {
    log(`\n Attention: the newer deployment of ${names(newer)} did not finish.`);
    log(` This run is about the complete one of ${record.deployedAt}.`);
  }
  return record;
}
