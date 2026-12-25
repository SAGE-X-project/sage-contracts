# SAGE Contracts Quick Start Guide

## 빠른 배포 가이드

### 1. 로컬 개발 환경 설정

```bash
# 1. 의존성 설치
cd v1/ethereum
npm install

# 2. 로컬 노드 실행 (새 터미널)
npm run node

# 3. 모든 컨트랙트 배포
npm run deploy:all
```

### 2. 배포 결과 확인

배포가 완료되면 다음과 같은 출력을 볼 수 있습니다. 주소와 트랜잭션 해시는 결과를 기다리기 전에 먼저 나옵니다:

```
 SAGE Deployment of All Contracts
================================================================================
 Network: localhost (localhost, chain ID 31337)
 Commit: <commit>
 Deployer: 0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266, balance 10000.0

 Deploying AgentCardVerifyHook...
    Record: deployments/localhost-agentcard-1729123456789.json, incomplete until the end
    Address: 0x5FbDB2315678afecb367f032d93F642f64180aa3, nonce 0
    Tx: 0x...
    Block: 1, gas used: 899225

 Deploying Ed25519Verifier...
    Address: 0xe7f1725E7734CE288F8367e1Bb143E90bb3F0512, nonce 1
    Tx: 0x...
    Block: 2, gas used: 2052334
    Accepts a valid signature and refuses an invalid one

 Deploying AgentCardRegistry...
    Address: 0x9fE46736679d2D9a65F0992F2272dE9f3c7fa6e0, nonce 2
    Tx: 0x...
    Block: 3, gas used: 5147638

 Saved: deployments/localhost-agentcard-1729123456789.json, deployments/localhost-latest.json

 AgentCard contracts:
   AgentCardVerifyHook:        0x5FbDB2315678afecb367f032d93F642f64180aa3
   Ed25519Verifier:            0xe7f1725E7734CE288F8367e1Bb143E90bb3F0512
   AgentCardRegistry:          0x9fE46736679d2D9a65F0992F2272dE9f3c7fa6e0
   Gas used:                   8099197

 Owners:
   AgentCardRegistry:          0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266
   AgentCardVerifyHook:        0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266

 To give both contracts to another owner, call transferOwnership(address) on each of them, or set
 NEW_OWNER_ADDRESS for the next deployment. The new owner then has to call acceptOwnership().

 Deploying ERC8004ValidationRegistry...
    Record: deployments/localhost-erc8004-1729123456789.json, incomplete until the end
    Address: 0xCf7Ed3AccA5a467e9e704C703E8D87F634fB0Fc9, nonce 3
    Tx: 0x...
    Block: 4, gas used: 2204659

 Deploying ERC8004ReputationRegistry...
    Address: 0xDc64a140Aa3E981100a9becA4E685f962f0cF6C9, nonce 4
    Tx: 0x...
    Block: 5, gas used: 1062946

 Deploying ERC8004IdentityRegistry...
    Address: 0x5FC8d32690cc91D4c39d9d3abcBD16989F875707, nonce 5
    Tx: 0x...
    Block: 6, gas used: 1081410

 Saved: deployments/localhost-erc8004-1729123456789.json, deployments/localhost-erc8004-latest.json

 ERC-8004 registries:
   ERC8004ValidationRegistry:  0xCf7Ed3AccA5a467e9e704C703E8D87F634fB0Fc9
   ERC8004ReputationRegistry:  0xDc64a140Aa3E981100a9becA4E685f962f0cF6C9
   ERC8004IdentityRegistry:    0x5FC8d32690cc91D4c39d9d3abcBD16989F875707
   Gas used:                   4349015

 Deploying SimpleMultiSig...
    Record: deployments/localhost-governance-1729123456789.json, incomplete until the end
    Address: 0x0165878A594ca255338adfa4d48449f69242Eb8F, nonce 6
    Tx: 0x...
    Block: 7, gas used: 1354390

 Deploying TEEKeyRegistry...
    Address: 0xa513E6E4b8f2a923D98304ec87F64353C4D5C853, nonce 7
    Tx: 0x...
    Block: 8, gas used: 2945663

 Saved: deployments/localhost-governance-1729123456789.json, deployments/localhost-governance-latest.json

 Governance contracts:
   SimpleMultiSig:             0x0165878A594ca255338adfa4d48449f69242Eb8F
   TEEKeyRegistry:             0xa513E6E4b8f2a923D98304ec87F64353C4D5C853
   Gas used:                   4300053
```

배포가 중간에 멈추면 그때까지의 주소가 `"complete": false`로 표시된 기록 파일에 남고, 다음 배포는 그 내용을 보여 주고
멈춥니다. 로컬 노드의 기록은 `npm run clean:deployments`로 지웁니다.

### 3. 배포된 컨트랙트 주소 확인

```bash
cat deployments/localhost-latest.json             # AgentCard
cat deployments/localhost-erc8004-latest.json     # ERC-8004 레지스트리
cat deployments/localhost-governance-latest.json  # 거버넌스
```

## 주요 명령어

### 로컬 노드 관리

```bash
# 로컬 노드 실행
npm run node

# 로컬 노드 중지
npm run node:stop

# 로컬 노드 재시작
npm run node:restart

# 포트 상태 확인
npm run node:status
```

### 컨트랙트 배포

```bash
# 모든 컨트랙트 배포 (권장)
npm run deploy:all

# AgentCard만 배포
npm run deploy:localhost

# 테스트넷 배포 (npm ci를 마친 새 clone에서 실행한다. README.md의 Deployment 참고)
npm run deploy:all:ethereum:sepolia  # Ethereum Sepolia
npm run deploy:all:kaia:kairos       # Kaia Kairos
npm run deploy:all:bsc:testnet       # BSC Testnet
npm run deploy:all:base:sepolia      # Base Sepolia
npm run deploy:all:arbitrum:sepolia  # Arbitrum Sepolia
npm run deploy:all:optimism:sepolia  # Optimism Sepolia

# 메인넷 배포
npm run deploy:all:ethereum:mainnet  # Ethereum Mainnet
npm run deploy:all:kaia:mainnet      # Kaia Mainnet
npm run deploy:all:bsc:mainnet       # BSC Mainnet
npm run deploy:all:base:mainnet      # Base Mainnet
npm run deploy:all:arbitrum:mainnet  # Arbitrum Mainnet
npm run deploy:all:optimism:mainnet  # Optimism Mainnet
```

### 테스트

```bash
# 모든 테스트 실행
npm test

# 특정 테스트 파일 실행
npx hardhat test test/AgentCardRegistry.test.js --network localhost

# 커버리지 테스트
npm run coverage
```

## 배포된 컨트랙트 사용 예제

아래 예제는 `npm run deploy:all`로 배포한 뒤 실행한다. 각각 `scripts/my-example.js`처럼 파일로 저장하고 다음 명령으로 실행한다.

```bash
npx hardhat run scripts/my-example.js --network localhost
```

### ERC8004IdentityRegistry - Agent 등록

```javascript
import fs from "node:fs";
import { network } from "hardhat";

const { ethers } = await network.create();
const { contracts } = JSON.parse(fs.readFileSync("deployments/localhost-erc8004-latest.json"));
const identity = await ethers.getContractAt("ERC8004IdentityRegistry", contracts.ERC8004IdentityRegistry.address);

// Agent 등록: 트랜잭션을 보낸 계정이 agent의 주소가 된다. 계정 하나는 agent 하나만 등록할 수 있다
const agentId = `did:sage:ethereum:test-${Date.now()}`;
await (await identity.registerAgent(agentId, "https://agent.example.com")).wait();
console.log("Agent registered:", agentId);

// Agent 조회
const agent = await identity.resolveAgent(agentId);
console.log("Address:", agent.agentAddress);
console.log("Endpoint:", agent.endpoint);
console.log("Active:", agent.isActive);
```

### ERC8004ValidationRegistry - 검증 요청

```javascript
import fs from "node:fs";
import { network } from "hardhat";

const { ethers } = await network.create();
const { contracts } = JSON.parse(fs.readFileSync("deployments/localhost-erc8004-latest.json"));
const validation = await ethers.getContractAt("ERC8004ValidationRegistry", contracts.ERC8004ValidationRegistry.address);
const [, serverAgent] = await ethers.getSigners();

// 검증 요청: 1 = STAKE, 2 = TEE, 3 = HYBRID
const { timestamp } = await ethers.provider.getBlock("latest");
const request = [
  ethers.id("task-1"),        // 작업 ID
  serverAgent.address,        // 검증받을 agent
  ethers.id("task output"),   // 결과물의 해시
  1,
  timestamp + 24 * 3600,      // 마감 시각
];
const value = await validation.minStake(); // 요청자가 맡기는 금액
const receipt = await (await validation.requestValidation(...request, { value })).wait();

// 요청 ID는 이벤트에서 읽는다
const { requestId } = receipt.logs[0].args;
console.log("Validation request created:", requestId);
console.log("Requester:", (await validation.getValidationRequest(requestId)).requester);
```

### AgentCardRegistry - Commit-Reveal 등록

```javascript
import fs from "node:fs";
import { network } from "hardhat";

const { ethers } = await network.create();
const { contracts } = JSON.parse(fs.readFileSync("deployments/localhost-latest.json"));
const registry = await ethers.getContractAt("AgentCardRegistry", contracts.AgentCardRegistry.address);
const [owner] = await ethers.getSigners();
const { chainId } = await ethers.provider.getNetwork();

const did = `did:sage:ethereum:${ethers.hexlify(ethers.randomBytes(20))}`;
const agentKey = ethers.Wallet.createRandom().signingKey; // agent의 서명 키. 다른 곳에 공개한 적이 없어야 한다
const keys = [agentKey.publicKey];                        // secp256k1 공개키 65바이트
const salt = ethers.hexlify(ethers.randomBytes(32));

// Step 1: Commit. 함께 보낸 ETH는 등록할 때 stake가 된다
const commitment = ethers.keccak256(
  ethers.AbiCoder.defaultAbiCoder().encode(
    ["string", "bytes[]", "address", "bytes32", "uint256"],
    [did, keys, owner.address, salt, chainId]
  )
);
await (await registry.commitRegistration(commitment, { value: await registry.registrationStake() })).wait();
console.log("Committed. Waiting 61 seconds...");
await new Promise((resolve) => setTimeout(resolve, 61_000)); // 1분 뒤부터 1시간 안에 등록한다

// Step 2: Reveal. 키마다 그 키로 서명한 증명을 낸다
const digest = ethers.sha256(ethers.toUtf8Bytes(`SAGE-PoP:${did}:${keys[0].slice(2)}`));
const { r, s, yParity } = agentKey.sign(digest);
await (await registry.registerAgentWithParams({
  did,
  name: "My Agent",
  description: "Quick start example",
  endpoint: "https://agent.example.com",
  capabilities: "{}",
  keys,
  keyTypes: [0], // 0 = ECDSA, 1 = Ed25519, 2 = X25519
  signatures: [ethers.concat([r, s, ethers.toBeHex(yParity, 1)])],
  salt,
})).wait();
console.log("Agent registered:", did);
console.log("Agent ID:", await registry.didToAgentId(did));
```

등록한 에이전트는 1시간이 지난 뒤 `activateAgent(agentId)`로 활성화한다. 키 여러 개로 등록하는 방법과 등록에 실패했을 때
할 일은 [통합 가이드](docs/INTEGRATION-GUIDE.md)에 있다.

## Hardhat Console 사용

```bash
npx hardhat console --network localhost
```

Console에서:

```javascript
// 네트워크에 연결하고 배포 정보 로드
const { ethers } = await network.create()
const { contracts } = JSON.parse(fs.readFileSync("deployments/localhost-latest.json"))

// 컨트랙트 가져오기
const registry = await ethers.getContractAt("AgentCardRegistry", contracts.AgentCardRegistry.address)

// 조회
await registry.registrationStake()
await registry.getAgentsByOwner((await ethers.getSigners())[0].address)
```

에이전트를 조회하는 명령은 [조회 명령어 모음](docs/QUERY_COMMANDS.md)에 있다.

## 트러블슈팅

### 문제: "insufficient funds" 오류

**해결책**: 배포자 계정 잔액 확인
```bash
npm run check-balance -- --network localhost
```

### 문제: "Nonce too high" 오류

**해결책**: Hardhat 노드 재시작
```bash
npm run node:restart
```

### 문제: 포트 8545가 이미 사용 중

**해결책**: 포트 정리
```bash
npm run port:clean
npm run node
```

### 문제: 컨트랙트 배포 실패

**해결책**: 컴파일 후 재배포
```bash
npm run clean
npm run compile
npm run deploy:all
```

## 더 자세한 정보

상세한 사용 방법은 다음 문서를 참고하세요:

- **전체 배포 가이드**: [README.md](README.md#deployment)
- **ERC-8004 명세**: [contracts/erc-8004/standalone/README.md](contracts/erc-8004/standalone/README.md)
- **Hardhat 설정**: [hardhat.config.js](hardhat.config.js)

## 지원

문제가 발생하면:
- GitHub Issues: https://github.com/sage-x-project/sage/issues
- Documentation: https://docs.sage-x-project.org
