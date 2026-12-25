#  Agent 조회 명령어 모음

**Version**: 2.1 (AgentCard Architecture)
**Last Updated**: 2026-12-25

모든 명령은 `v1/ethereum` 폴더에서 실행한다. 예제는 로컬 노드의 `AgentCardRegistry`를 조회한다.

## 1. 준비

배포 스크립트는 에이전트를 등록하지 않는다. 조회할 대상이 필요하면 시험용 에이전트를 하나 등록한다.

```bash
npm run compile            # ABI 생성
npm run node               # 터미널 1: 로컬 노드

npm run deploy:localhost   # 터미널 2: AgentCard 컨트랙트 배포
npm run test:deployed      # Test Account 1 소유의 에이전트를 등록하고 활성화
```

레지스트리 주소는 `deployments/localhost-latest.json`에 있다. 새로 띄운 노드에 `npm run deploy:localhost`를 처음 실행하면
아래 예제에 나오는 `0x9fE46736679d2D9a65F0992F2272dE9f3c7fa6e0`이 된다.

```bash
node -p "JSON.parse(require('fs').readFileSync('deployments/localhost-latest.json')).contracts.AgentCardRegistry.address"
```

## 2. Curl을 사용한 직접 RPC 호출

### getAgentsByOwner 호출
```bash
# Test Account 1의 agents 조회. data는 selector 0x1ab6f888 뒤에 32바이트로 채운 주소를 붙인 값이다
curl -X POST http://localhost:8545 \
  -H "Content-Type: application/json" \
  --data '{
    "jsonrpc": "2.0",
    "method": "eth_call",
    "params": [{
      "to": "0x9fE46736679d2D9a65F0992F2272dE9f3c7fa6e0",
      "data": "0x1ab6f88800000000000000000000000070997970c51812dc3a010c7d01b50e0d17dc79c8"
    }, "latest"],
    "id": 1
  }'
```

### 이벤트 로그 조회
```bash
# AgentRegistered(bytes32,string,address,uint256) 이벤트 조회
curl -X POST http://localhost:8545 \
  -H "Content-Type: application/json" \
  --data '{
    "jsonrpc": "2.0",
    "method": "eth_getLogs",
    "params": [{
      "fromBlock": "0x0",
      "toBlock": "latest",
      "address": "0x9fE46736679d2D9a65F0992F2272dE9f3c7fa6e0",
      "topics": ["0x1d1edfbe93d381ab532cea862c0ee3fde2e6e88803b77f675fe3946635608ade"]
    }],
    "id": 1
  }'
```

topic은 이벤트 서명의 해시다. 다른 이벤트의 topic도 같은 방법으로 구한다.

```bash
node -p "require('ethers').id('AgentRegistered(bytes32,string,address,uint256)')"
```

## 3. Hardhat Console 사용

```bash
npx hardhat console --network localhost
```

Console에서:
```javascript
// 네트워크에 연결하고 컨트랙트를 가져온다. 아래 예제는 모두 이 registry를 쓴다
const { ethers } = await network.create()
const registry = await ethers.getContractAt("AgentCardRegistry", "0x9fE46736679d2D9a65F0992F2272dE9f3c7fa6e0")

// Test Account 1의 agents 조회
const agentIds = await registry.getAgentsByOwner("0x70997970C51812dc3A010C7d01b50e0d17dc79C8")
console.log("Agent IDs:", agentIds)

// 첫 번째 agent 상세 정보
const agentId = agentIds[0]
const agent = await registry.getAgent(agentId)
console.log("DID:", agent.did)
console.log("Name:", agent.name)
console.log("Active:", agent.active)
console.log("Keys:", agent.keyHashes)
console.log("KEM Public Key:", agent.kemPublicKey)

// 특정 키 조회
// X25519 키의 keyHash에는 agentId가 들어가므로 공개키에서 계산하지 말고 keyHashes에서 읽는다
const keyInfo = await registry.getKey(agent.keyHashes[0])
console.log("Key type:", keyInfo.keyType) // 0n=ECDSA, 1n=Ed25519, 2n=X25519
console.log("Key data:", keyInfo.keyData)
console.log("Verified:", keyInfo.verified)

// DID로 Agent 조회. 등록되지 않은 DID면 owner가 0 주소인 빈 값이 나온다
const agentByDID = await registry.getAgentByDID(agent.did)
console.log("Owner:", agentByDID.owner)

// 모든 등록 이벤트 조회. 이름이 같은 이벤트가 둘이므로 서명까지 적는다
const registered = registry.filters["AgentRegistered(bytes32,string,address,uint256)"]
const events = await registry.queryFilter(registered())
for (const event of events) {
  console.log("Agent ID:", event.args.agentId)
  console.log("Owner:", event.args.owner)
  // 이벤트에는 DID의 해시만 있으므로 DID는 컨트랙트에서 읽는다
  console.log("DID:", (await registry.getAgent(event.args.agentId)).did)
}
```

## 4. 간단한 One-liner 조회 스크립트

### 현재 등록된 모든 Agent 확인
```bash
node -e "
const ethers = require('ethers');
const fs = require('fs');
const provider = new ethers.JsonRpcProvider('http://localhost:8545');
const abi = JSON.parse(fs.readFileSync('./artifacts/contracts/AgentCardRegistry.sol/AgentCardRegistry.json')).abi;
const registry = new ethers.Contract('0x9fE46736679d2D9a65F0992F2272dE9f3c7fa6e0', abi, provider);
const registered = registry.filters['AgentRegistered(bytes32,string,address,uint256)'];
registry.queryFilter(registered()).then(async (events) => {
  console.log('Total agents registered:', events.length);
  for (const [i, { args }] of events.entries()) {
    console.log(i + 1 + '. Agent ID:', args.agentId);
    console.log('   Owner:', args.owner);
    console.log('   DID:', (await registry.getAgent(args.agentId)).did);
  }
}).catch(console.error).finally(() => provider.destroy());
"
```

### Test Account 1의 Agent 확인
```bash
node -e "
const ethers = require('ethers');
const fs = require('fs');
const provider = new ethers.JsonRpcProvider('http://localhost:8545');
const abi = JSON.parse(fs.readFileSync('./artifacts/contracts/AgentCardRegistry.sol/AgentCardRegistry.json')).abi;
const registry = new ethers.Contract('0x9fE46736679d2D9a65F0992F2272dE9f3c7fa6e0', abi, provider);
registry.getAgentsByOwner('0x70997970C51812dc3A010C7d01b50e0d17dc79C8').then(async (ids) => {
  console.log('Found', ids.length, 'agent(s)');
  for (const id of ids) {
    const agent = await registry.getAgent(id);
    console.log('Name:', agent.name);
    console.log('DID:', agent.did);
    console.log('Active:', agent.active);
    console.log('Keys:', agent.keyHashes.length, 'keys');
    console.log('KEM Key:', agent.kemPublicKey !== '0x' ? 'Yes' : 'No');
    console.log('---');
  }
}).catch(console.error).finally(() => provider.destroy());
"
```

## 5. AgentCard 특화 조회 명령어

아래 예제는 3절의 Console에서 이어서 실행한다. `registry`, `agentId`, `agent`를 그대로 쓴다.

### Multi-Key 정보 조회
```javascript
// Agent의 모든 키 조회
const keyTypeNames = ["ECDSA", "Ed25519", "X25519"]
console.log("Total keys:", agent.keyHashes.length)

for (const keyHash of agent.keyHashes) {
  const { keyType, keyData, verified } = await registry.getKey(keyHash)
  console.log("Key Type:", keyTypeNames[Number(keyType)])
  console.log("Key Data:", keyData)
  console.log("Verified:", verified)
  console.log("---")
}
```

### KEM Public Key 조회
```javascript
// KEM 공개키 (X25519) 확인. X25519 키가 없으면 "0x"다
if (agent.kemPublicKey !== "0x") {
  console.log("KEM Public Key (X25519):", agent.kemPublicKey)
  console.log("Length:", ethers.dataLength(agent.kemPublicKey), "bytes") // 32
} else {
  console.log("No KEM public key set")
}
```

### Activation Status 확인
```javascript
// 활성화 상태와 활성화할 수 있는 시각 확인
const activationTime = await registry.agentActivationTime(agentId)
console.log("Active:", (await registry.getAgent(agentId)).active)
console.log("Closed:", await registry.agentClosed(agentId))
console.log("Activation Time:", new Date(Number(activationTime) * 1000).toISOString())

// 이 계정이 지금 활성화할 수 있는지는 트랜잭션을 보내지 않고 호출해 본다
const [account] = await ethers.getSigners()
const refusal = await registry.connect(account).activateAgent.staticCall(agentId).then(() => null, (error) => error.message)
console.log("Can activate:", refusal === null, refusal ?? "")
```

활성화 시각이 지났다고 해서 누구나 활성화할 수 있는 것은 아니다. 한 번이라도 비활성화한 에이전트는 소유자와 승인된
operator만 활성화할 수 있고, 닫은 에이전트는 아무도 활성화할 수 없다. 레지스트리가 일시 중지된 동안에도 활성화할 수
없다. 위의 호출은 이 조건을 모두 확인하고, 거부하면 그 이유를 돌려준다.

### 마지막 변경 확인
```javascript
// 에이전트가 바뀔 때마다 updatedAt에 시각을 적고 agentNonce를 1 늘린다
const { registeredAt, updatedAt } = await registry.getAgent(agentId)
console.log("Registered:", new Date(Number(registeredAt) * 1000).toISOString())
console.log("Updated:", new Date(Number(updatedAt) * 1000).toISOString())
console.log("Changes:", await registry.agentNonce(agentId))
```

등록한 뒤에 키, 정보, 활성 상태를 바꾸거나 에이전트를 닫으면 변경으로 센다. operator 승인과 승인 철회는 세지 않는다.

### Stake 정보 조회
```javascript
// Agent의 stake 금액 확인
const stake = await registry.agentStakes(agentId)
console.log("Stake:", ethers.formatEther(stake), "ETH")

// 전역 stake 요구사항
const requiredStake = await registry.registrationStake()
console.log("Required Stake:", ethers.formatEther(requiredStake), "ETH")

// 아직 등록에 쓰지 않은 예치금
const deposit = await registry.commitmentDeposits(agent.owner)
console.log("Deposit:", ethers.formatEther(deposit), "ETH")
```

`agentStakes`는 에이전트를 등록할 때까지 낸 금액이며, 그 뒤에 `registrationStake`가 바뀌어도 그대로다. 소유자가
`closeAgent`로 에이전트를 닫으면 stake를 돌려받고 이 값은 0이 된다. stake 없이 등록한 에이전트도 0이므로, 닫혔는지는
`agentClosed`로 확인한다.

### Reputation 정보 조회
```javascript
// Agent owner의 reputation 확인
const reputation = await registry.agentReputations(agent.owner)
console.log("Successful Interactions:", reputation.successfulInteractions)
console.log("Failed Interactions:", reputation.failedInteractions)
console.log("Reputation Score:", reputation.reputationScore, "/ 100")
console.log("Verified:", reputation.verified)
```
