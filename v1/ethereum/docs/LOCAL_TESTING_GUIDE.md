# SAGE Contracts Local Testing Guide

**Version**: 2.0 (AgentCard Architecture)
**Last Updated**: 2025-11-01

로컬 환경에서 SAGE 컨트랙트를 배포하고 테스트하는 방법입니다.

##  Quick Start

가장 빠르게 시작하는 방법:

```bash
# 1. 전체 설정 (노드 시작 + 컨트랙트 배포)
./bin/deploy-local.sh
# 옵션 6 선택

# 2. 배포된 컨트랙트와 상호작용
./bin/deploy-local.sh
# 옵션 3 선택
```

##  Prerequisites

- Node.js v18+ 
- npm or yarn
- 의존성 설치: `npm install`

##  Step-by-Step Guide

### 1. Hardhat 로컬 노드 시작

```bash
./bin/deploy-local.sh
# 옵션 1 선택
```

또는 수동으로:

```bash
npx hardhat node
```

이렇게 하면:
- 로컬 블록체인이 `http://localhost:8545`에서 실행됩니다
- 10개의 테스트 계정이 생성됩니다 (각각 10,000 ETH 보유)

### 2. 컨트랙트 배포

새 터미널에서:

```bash
./bin/deploy-local.sh
# 옵션 2 선택
```

또는 수동으로:

```bash
npx hardhat run scripts/deploy-local.js --network localhost
```

배포되는 컨트랙트:
- **AgentCardRegistry**: Multi-key 지원 및 ERC-8004 네이티브 구현
- **AgentCardStorage**: 분리된 스토리지 레이어
- **AgentCardVerifyHook**: DID 형식과 문법 검증, blacklist, hook 소유자가 남긴 키 기록 확인
- **Ed25519Verifier**: Ed25519 키 증명 검증 (레지스트리 생성자 인자)
- **ERC8004ValidationRegistry**: Task 검증 레지스트리
- **ERC8004ReputationRegistryV2**: Reputation 관리

### 3. 컨트랙트와 상호작용

```bash
./bin/deploy-local.sh
# 옵션 3 선택
```

또는 수동으로:

```bash
npx hardhat run scripts/interact-local.js --network localhost
```

상호작용 메뉴:
1. **Register Agent**: 새 AI 에이전트 등록
2. **View Agent**: 에이전트 정보 조회
3. **Update Agent**: 에이전트 메타데이터 업데이트
4. **Deactivate Agent**: 에이전트 비활성화
5. **Revoke Key**: 공개키 취소 (관련 에이전트 자동 비활성화)
6. **List Agents**: 특정 소유자의 모든 에이전트 조회
7. **Check Hooks**: Hook 설정 확인
8. **Test Signature**: 서명 생성 테스트

### 4. 자동화된 테스트 시나리오

```bash
./bin/deploy-local.sh
# 옵션 4 선택
```

이렇게 하면 전체 통합 테스트가 실행됩니다.

##  Example: Agent Registration (Multi-Key)

```javascript
// owner: 트랜잭션을 보내고 에이전트를 소유하는 계정(ETH가 있어야 한다)
// 1. Multi-key 데이터 준비
const crypto = require("node:crypto");
const rawPublicKey = (pair) =>
  ethers.hexlify(pair.publicKey.export({ type: "spki", format: "der" }).subarray(-32));

const did = "did:sage:ethereum:0x123...";
const ecdsaKey = ethers.Wallet.createRandom().signingKey;
const ed25519Pair = crypto.generateKeyPairSync("ed25519");
const x25519Pair = crypto.generateKeyPairSync("x25519"); // KME public key for HPKE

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
setTimeout(async () => {
  await registry.activateAgent(agentId);
}, 3600000);
```

첫 활성화는 누구나 할 수 있다. 에이전트를 한 번이라도 비활성화한 뒤에는 소유자와 승인된 operator만 다시
활성화할 수 있다. 레지스트리가 일시 중지된 동안에는 아무도 활성화할 수 없고, 비활성화는 할 수 있다.

commit에 보낸 ETH는 등록할 때 에이전트의 stake가 된다. 등록하지 않을 때는 `withdrawDeposit()`을 호출해 돌려받는다.
비활성화는 ETH를 옮기지 않고, 여러 번 호출해도 되며, `activateAgent`로 되돌릴 수 있다. 등록한 뒤에 stake를 돌려받으려면
소유자가 비활성 에이전트에 `closeAgent(agentId)`를 호출한다. 등록일부터 30일이 지나야 한다. 닫은 에이전트는 다시
활성화할 수 없고, 그 DID와 서명 키도 다시 등록할 수 없다.

##  Testing Features

### AgentCard 아키텍처 주요 기능:

1. **Multi-Key 지원**
   - ECDSA (secp256k1): Ethereum 호환 서명
   - Ed25519: 고성능 EdDSA 서명
   - X25519: HPKE 암호화 (KME public key)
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
   - AgentCardStorage: 독립된 스토리지 레이어
   - 가스 최적화
   - 업그레이드 용이성

## Troubleshooting

### 문제: "Hardhat node is not running"
```bash
# 노드 시작
npx hardhat node
# 또는
./bin/deploy-local.sh 옵션 1
```

### 문제: "Invalid signature"
- nonce 값 확인 (새 등록은 0, 업데이트는 1)
- 서명할 데이터 순서 확인
- `solidityPacked` 사용 확인 (not `encode`)

### 문제: "Registration cooldown active"
- 각 등록 사이 1분 대기
- 또는 다른 계정 사용

### 문제: Port 8545 already in use
```bash
# 기존 프로세스 종료
./bin/deploy-local.sh 옵션 5
# 또는
lsof -ti:8545 | xargs kill -9
```

##  Gas Usage

대략적인 가스 사용량 (AgentCard):
- Commit Registration: ~144,000 gas (계정의 첫 commit), 등록 전에 ETH 없이 다시 commit하면 ~53,000 gas
- Withdraw Deposit: ~42,000 gas
- Register Agent (3 keys): ~1,789,000 gas (secp256k1, Ed25519, X25519 키 하나씩)
- Activate Agent: ~59,000 gas
- Add Key: ~353,000 gas (secp256k1), ~824,000 gas (Ed25519)
- Revoke Key: ~54,000 gas
- Update Agent: ~53,000 gas
- Deactivate Agent: ~51,000 gas
- Close Agent: ~62,000 gas

##  Monitoring

로그 확인:
```bash
# Hardhat 노드 로그
tail -f hardhat-node.log

# 트랜잭션 모니터링
npx hardhat console --network localhost
> const registry = await ethers.getContractAt("AgentCardRegistry", "0x...")
> await registry.queryFilter(registry.filters.AgentRegistered())
```

## Advanced Usage

### Custom Scripts

`scripts/` 디렉토리에 커스텀 스크립트를 추가할 수 있습니다:

```javascript
// scripts/my-test.js
const hre = require("hardhat");

async function main() {
  const registry = await hre.ethers.getContractAt(
    "AgentCardRegistry",
    "0x5FbDB2315678afecb367f032d93F642f64180aa3"
  );

  // Your custom logic here
  // Example: Query agent by DID
  const agent = await registry.getAgentByDID("did:sage:ethereum:0x...");
  console.log("Agent:", agent);
}

main().catch(console.error);
```

실행:
```bash
npx hardhat run scripts/my-test.js --network localhost
```

### Hardhat Console

대화형 콘솔 사용:
```bash
npx hardhat console --network localhost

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