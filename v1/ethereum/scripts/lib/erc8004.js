// Deployment of the ERC-8004 registries that stand alone.

import { deployContract, printContracts } from './deployment.js';
import { createRecord } from './records.js';

const MIN_VALIDATOR_STAKE = '10000000000000000'; // 0.01 ether
const MIN_VALIDATORS = 3;
const CONSENSUS_THRESHOLD = 66; // percent

export async function deployErc8004(run) {
  const record = createRecord(run, 'erc8004');
  const validationArgs = [MIN_VALIDATOR_STAKE, MIN_VALIDATORS, CONSENSUS_THRESHOLD];
  const validation = await deployContract(run, record, 'ERC8004ValidationRegistry', validationArgs);
  await deployContract(run, record, 'ERC8004ReputationRegistry', [await validation.getAddress()]);
  await deployContract(run, record, 'ERC8004IdentityRegistry');
  const result = record.finish();
  printContracts(run, 'ERC-8004 registries', result);
  return result;
}
