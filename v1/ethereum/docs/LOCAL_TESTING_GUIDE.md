# SAGE Contracts Local Testing Guide

**Version**: 2.0 (AgentCard Architecture)
**Last Updated**: 2026-12-25

로컬 환경에서 SAGE 컨트랙트를 배포하고 테스트하는 방법입니다.

##  Quick Start

모든 명령은 `v1/ethereum` 폴더에서 실행한다.

```bash
npm install
npm run node               # 터미널 1: 로컬 노드

npm run deploy:localhost   # 터미널 2: AgentCard 컨트랙트 배포
npm run test:deployed      # 배포한 컨트랙트에 에이전트를 등록하고 확인
```

##  Prerequisites

- Node.js v22 이상
- npm
- 의존성 설치: `npm install`

##  Step-by-Step Guide

### 1. Hardhat 로컬 노드 시작

```bash
npm run node
```

이렇게 하면:
- 로컬 블록체인이 `http://127.0.0.1:8545`에서 실행됩니다
- 20개의 테스트 계정이 생성됩니다 (각각 10,000 ETH 보유)

### 2. 컨트랙트 배포

새 터미널에서 하나를 고릅니다:

```bash
npm run deploy:localhost   # AgentCard 컨트랙트 세 개
npm run deploy:all         # 거버넌스와 ERC-8004 레지스트리까지 전부
```

`deploy:localhost`는 다음을 배포하고 주소를 `deployments/localhost-latest.json`에 저장합니다:
- **AgentCardVerifyHook**: DID 형식과 문법 검증, blacklist, hook 소유자가 남긴 키 기록 확인
- **Ed25519Verifier**: Ed25519 키 증명 검증. 레지스트리가 이 주소를 바꿀 수 없으므로, 스크립트는 올바른 서명과 틀린
  서명을 하나씩 확인한 뒤에 레지스트리를 배포합니다
- **AgentCardRegistry**: Multi-key 지원 및 ERC-8004 네이티브 구현 (`AgentCardStorage`를 상속합니다)

`deploy:all`은 여기에 `SimpleMultiSig`, `TEEKeyRegistry`, `ERC8004IdentityRegistry`, `ERC8004ValidationRegistry`,
`ERC8004ReputationRegistry`를 더 배포합니다. AgentCard 주소는 똑같이 `localhost-latest.json`에, 나머지는
`localhost-erc8004-latest.json`과 `localhost-governance-latest.json`에 저장합니다.

배포가 중간에 멈추면 그때까지의 주소가 `"complete": false`로 표시된 기록 파일에 남고, 다음 배포는 이 파일의 내용을
보여 주고 멈춥니다. 로컬 노드에서는 `npm run clean:deployments`로 그 파일을 지우고 다시 배포하면 됩니다.

배포한 계정이 레지스트리와 hook의 소유자가 됩니다. 다른 주소로 넘기려면 `NEW_OWNER_ADDRESS`를 지정합니다. 새 소유자가
두 컨트랙트에 `acceptOwnership()`을 호출해야 넘어갑니다:

```bash
NEW_OWNER_ADDRESS=0x70997970C51812dc3A010C7d01b50e0d17dc79C8 npm run deploy:localhost
```

### 3. 배포한 컨트랙트 확인

```bash
npx hardhat run scripts/verify-deployment-local.js --network localhost   # 코드가 있는지 확인
npm run test:deployed:quick                                              # 설정을 읽어 확인
npm run test:deployed                                                    # 에이전트를 등록하고 활성화
```

`test:deployed`는 기다리지 않고 로컬 노드의 시계를 앞으로 옮깁니다. 그래서 로컬 노드에서만 실행됩니다.

등록된 에이전트를 조회하는 명령은 [조회 명령어 모음](QUERY_COMMANDS.md)에 있습니다.

### 4. 자동화된 테스트

```bash
npm test
```

테스트는 로컬 노드 없이 실행됩니다.

##  Example: Agent Registration (Multi-Key)

```javascript
// registry: AgentCardRegistry 컨트랙트, provider: 노드 연결
// owner: 트랜잭션을 보내고 에이전트를 소유하는 계정(ETH가 있어야 한다)
// 1. Multi-key 데이터 준비
const crypto = require("node:crypto");
const rawPublicKey = (pair) =>
  ethers.hexlify(pair.publicKey.export({ type: "spki", format: "der" }).subarray(-32));

// 아직 공개한 적이 없는 새 키를 쓴다. 주소로 만든 DID처럼 남이 짐작할 수 있는 DID는 먼저 등록될 수 있다
const did = `did:sage:ethereum:${ethers.hexlify(ethers.randomBytes(20))}`;
const ecdsaKey = ethers.Wallet.createRandom().signingKey;
const ed25519Pair = crypto.generateKeyPairSync("ed25519");
const x25519Pair = crypto.generateKeyPairSync("x25519"); // KEM public key for HPKE

const keys = [
  ecdsaKey.publicKey,         // ECDSA (65 bytes uncompressed)
  rawPublicKey(ed25519Pair),  // Ed25519 (32 bytes)
  rawPublicKey(x25519Pair),   // X25519 (32 bytes)
];

const keyTypes = [0, 1, 2]; // ECDSA, Ed25519, X25519

// 2. Commit 생성
const salt = ethers.hexlify(ethers.randomBytes(32));
const network = await provider.getNetwork();
const commitHash = ethers.keccak256(
  ethers.AbiCoder.defaultAbiCoder().encode(
    ["string", "bytes[]", "address", "bytes32", "uint256"],
    [did, keys, owner.address, salt, network.chainId]
  )
);

// 3. Commit 제출 (0.01 ETH stake)
await registry.commitRegistration(commitHash, {
  value: ethers.parseEther("0.01")
});

// 4. 60초 대기 후 Reveal
await new Promise(resolve => setTimeout(resolve, 61000));

// 5. 키마다 증명 생성
// 서명 키는 SHA-256("SAGE-PoP:" || DID || ":" || 공개키의 소문자 hex)에 그 키로 직접 서명한다.
const proofDigest = (publicKey) =>
  ethers.sha256(ethers.toUtf8Bytes(`SAGE-PoP:${did}:${publicKey.slice(2)}`));

const sig = ecdsaKey.sign(proofDigest(keys[0]));
const ecdsaProof = ethers.concat([sig.r, sig.s, ethers.toBeHex(sig.yParity, 1)]); // v는 0 또는 1
const ed25519Proof = ethers.hexlify(
  crypto.sign(null, ethers.getBytes(proofDigest(keys[1])), ed25519Pair.privateKey)
);

// X25519 키에는 증명이 없으므로 빈 값을 넣는다. 다른 값을 넣으면 등록을 거부한다.
const x25519Proof = "0x";

// 6. Registration params 준비
const params = {
  did,
  name: "My AI Assistant",
  description: "A helpful AI agent",
  endpoint: "https://myagent.ai",
  capabilities: JSON.stringify(["chat", "code", "analysis"]),
  keys,
  keyTypes,
  signatures: [ecdsaProof, ed25519Proof, x25519Proof],
  salt
};

// 7. 에이전트 등록
const tx = await registry.registerAgentWithParams(params);
await tx.wait();

// 8. 1시간 후 활성화
const agentId = await registry.didToAgentId(did);
setTimeout(async () => {
  await registry.activateAgent(agentId);
}, 3600000);
```

첫 활성화는 누구나 할 수 있다. 에이전트를 한 번이라도 비활성화한 뒤에는 소유자와 승인된 operator만 다시
활성화할 수 있다. 레지스트리가 일시 중지된 동안에는 아무도 활성화할 수 없다. 비활성화와 키 취소(`revokeKey`)는 할 수 있다.

commit에 보낸 ETH는 등록할 때 에이전트의 stake가 된다. 등록하지 않을 때는 `withdrawDeposit()`을 호출해 돌려받는다. ETH는
낸 계정에만 돌아가므로, ETH를 받지 못하는 컨트랙트가 commit하면 그 ETH는 영영 돌려받지 못한다.
비활성화는 ETH를 옮기지 않고, 여러 번 호출해도 되며, `activateAgent`로 되돌릴 수 있다. 등록한 뒤에 stake를 돌려받으려면
소유자가 비활성 에이전트에 `closeAgent(agentId)`를 호출한다. 등록일부터 30일이 지나야 한다. 닫은 에이전트는 다시
활성화할 수 없고, 키와 정보도 바꿀 수 없다. 그 DID와 서명 키도 다시 등록할 수 없다.

##  Testing Features

### AgentCard 아키텍처 주요 기능:

1. **Multi-Key 지원**
   - ECDSA (secp256k1): Ethereum 호환 서명
   - Ed25519: 고성능 EdDSA 서명
   - X25519: HPKE 암호화 (KEM public key)
   - 최대 10개 키 등록 가능

2. **강화된 보안**
   - Commit-reveal 패턴 (front-running 방지)
   - 0.01 ETH stake 요구사항
   - 1시간 time-lock 활성화
   - Rate limiting (하루 24개 제한)
   - Public key 재사용 방지
   - Blacklist/Whitelist

3. **ERC-8004 네이티브 구현**
   - Identity Registry (native)
   - Validation Registry
   - Reputation Registry
   - AgentDomain 지원

4. **스토리지 분리**
   - AgentCardStorage: 상태 변수, 구조체, 이벤트를 모아 둔 추상 컨트랙트
   - 레지스트리는 업그레이드할 수 없다. 새 버전은 빈 상태로 새로 배포한다

## Troubleshooting

### 문제: `Cannot connect to the network "localhost"`
```bash
# 노드 시작
npm run node
```

### 문제: "Invalid ECDSA key proof" 또는 "Invalid Ed25519 key proof"
- 등록하는 키 자신으로 서명했는지 확인. 계정의 키나 다른 에이전트 키로 만든 서명은 거부된다
- 서명한 값이 `SHA-256("SAGE-PoP:" || DID || ":" || 공개키의 소문자 hex)`인지 확인
- secp256k1 서명은 65바이트 `r || s || v`이고 `v`는 0 또는 1이다
- `keys`, `keyTypes`, `signatures`의 순서가 같은지 확인

### 문제: "Invalid reveal"
- DID, 키, 소유자 주소, salt, chain ID가 commit할 때와 같은지 확인
- `solidityPacked`가 아니라 `AbiCoder.encode`로 해시를 만들었는지 확인

### 문제: "Reveal too soon" 또는 "Commitment expired"
- commit하고 1분 뒤부터 1시간 안에 등록한다. 지났으면 다시 commit한다. 낸 ETH는 그대로 인정된다

### 문제: Port 8545 already in use
```bash
npm run node:stop
```

##  Gas Usage

대략적인 가스 사용량 (AgentCard):
- Commit Registration: ~144,000 gas (계정의 첫 commit), 등록 전에 ETH 없이 다시 commit하면 ~53,000 gas
- Withdraw Deposit: ~42,000 gas
- Register Agent (3 keys): ~1,813,000 gas (secp256k1, Ed25519, X25519 키 하나씩)
- Activate Agent: ~70,000 gas
- Add Key: ~382,000 gas (secp256k1), ~838,000 gas (Ed25519)
- Revoke Key: ~64,000 gas
- Update Agent: ~55,000 gas
- Deactivate Agent: ~63,000 gas
- Close Agent: ~73,000 gas

##  Monitoring

노드의 로그는 `npm run node`를 실행한 터미널에 나온다. 레지스트리의 이벤트는 Console에서 조회한다:

```bash
npx hardhat console --network localhost
> const { ethers } = await network.create()
> const registry = await ethers.getContractAt("AgentCardRegistry", "0x...")
> await registry.queryFilter(registry.filters["AgentRegistered(bytes32,string,address,uint256)"]())
```

## Advanced Usage

### Custom Scripts

`scripts/` 디렉토리에 커스텀 스크립트를 추가할 수 있습니다:

```javascript
// scripts/my-test.js
import { network } from "hardhat";

const { ethers } = await network.create();
const registry = await ethers.getContractAt(
  "AgentCardRegistry",
  "0x9fE46736679d2D9a65F0992F2272dE9f3c7fa6e0" // deployments/localhost-latest.json의 주소
);

// Your custom logic here
// Example: Query agent by DID
const agent = await registry.getAgentByDID("did:sage:ethereum:0x...");
console.log("Agent:", agent);
```

실행:
```bash
npx hardhat run scripts/my-test.js --network localhost
```

### Hardhat Console

대화형 콘솔 사용:
```bash
npx hardhat console --network localhost

> const { ethers } = await network.create()
> const [owner, agent1] = await ethers.getSigners()
> const registry = await ethers.getContractAt("AgentCardRegistry", "0x...")
> await registry.owner()
> await registry.registrationStake() // 0.01 ETH
> await registry.activationDelay()   // 3600 seconds (1 hour)
```

##  Next Steps

1. 로컬 테스트 완료 후 테스트넷 배포
2. Frontend 애플리케이션 연동
3. 추가 Hook 구현 (예: AI 모델 검증)
4. 성능 최적화 및 가스 효율성 개선

## Support

문제가 있으신가요?
- GitHub Issues: [프로젝트 저장소]
- Documentation: [이 가이드]
- Contract Source: `/contracts/`