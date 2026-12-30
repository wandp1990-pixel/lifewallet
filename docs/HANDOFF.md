# LifeWallet 세션 인수인계

[진행표 #10](https://github.com/wandp1990-pixel/lifewallet/issues/10) · [전체 로드맵](ROADMAP.md) · [Claude 프로젝트 지침](../CLAUDE.md)

## Claude에서 시작하기

GitHub의 `wandp1990-pixel/lifewallet` 저장소를 연결하거나 복제하고 **저장소 루트**에서 시작한다. 새 세션에서는 기존 대화와 권한이 자동으로 이어지지 않는다. 프로젝트 지침과 역할 정의는 저장소에 들어 있다.

| 원하는 작업 | Claude Code에서 입력 |
| --- | --- |
| 진행 상태와 다음 항목만 확인 | `/lifewallet-next` |
| 한 차수 검토와 재현 | `/lifewallet-next 검토` |
| 한 차수 수정·검증과 진행표 갱신 | `/lifewallet-next 수정` |

프로젝트 명령을 지원하지 않는 Claude에서는 아래 문구를 사용한다. GitHub 읽기 전용 연결만 있으면 코드 실행이나 이슈 갱신은 별도의 작업 환경이 필요하다.

> LifeWallet 저장소의 CLAUDE.md와 docs/HANDOFF.md, GitHub 이슈 #10의 최신 본문과 댓글을 읽어줘. docs/ROADMAP.md에서 진행 중이거나 첫 미완료인 한 차수만 다뤄줘. 기존 구현과 테스트를 먼저 확인하고 필요한 부분만 수정한 뒤 임시 DB에서 검증해줘. 검증된 세부 항목만 체크하고 결과와 다음 항목을 기록해줘. PR, 병합, 운영 배포는 별도 요청을 기다려줘.

## 환경 준비

14차 검증 환경은 Linux, Node.js **24.22.3**, npm **11.19.1**, Next.js **16.2.6**이다. [잠금 파일](../package-lock.json)과 `npm ci`를 사용한다. 날짜와 회계월은 한국 시간 기준이다. 아래는 Bash 기준이다.

새 복제본이 필요한 경우에만 실행한다. 이미 수정 중인 작업 폴더를 덮어쓰지 않는다.

```bash
git clone https://github.com/wandp1990-pixel/lifewallet.git
cd lifewallet
git status -sb
git log -1 --oneline
node --version
npm --version
npm ci
```

환경 파일이 없는 테스트용 복제본에서 다음을 실행한다. **빌드와 서버 시작도 DB를 초기화할 수 있다.** 아래 값은 현재 셸과 자식 프로세스에 적용한다. 새 터미널을 열면 다시 설정한다.

```bash
prepare_lifewallet_test_db() {
  local db_dir
  db_dir="$(mktemp -d)" || return 1
  unset TURSO_AUTH_TOKEN WORK_AUTH_SECRET WORK_MCP_TOKEN WORK_MCP_ALLOWED_EMAIL
  unset WORK_MCP_ORIGIN GOOGLE_CLIENT_ID GOOGLE_CLIENT_SECRET GEMINI_API_KEY
  export TURSO_DATABASE_URL="file:$db_dir/build.db"
  export NEXT_TELEMETRY_DISABLED=1
}
prepare_lifewallet_test_db
```

- 환경 설정에 실패하거나 기존 `.env*`가 보이면 대상 DB를 확인할 때까지 빌드·서버·테스트를 실행하지 않는다. 운영 환경 파일을 내려받거나 복사하지 않는다.
- 개발 서버가 필요하면 이 셸에서 `npm run dev:fresh`를 사용한다. 이 명령은 `.next`를 지우므로 빌드·HTTP 검사와 같은 폴더에서 동시에 실행하지 않는다.
- GitHub CLI가 연결돼 있으면 `gh issue view 10 --repo wandp1990-pixel/lifewallet --json body,comments,state`로 진행표를 읽는다. GitHub 웹에서도 같은 본문을 읽고 편집할 수 있다.
- GitHub 이슈 편집, 브랜치 게시, 병합, Vercel 배포 및 실제 앱 로그인은 각각 별도 권한이다. 로컬 자동 검사에는 운영 계정이나 키가 필요 없다. 실제 로그인과 MCP 연결이 필요한 경우에만 [연결 문서](WORK_MCP.md)의 설정을 확인한다.
- 기존 개인 작업 공간에서만 사용하던 상위 문서는 공개 저장소에 포함하지 않는다. 해당 환경에 접근할 권한이 있으면 상위 LifeWallet 지침도 확인한다. 독립 복제본에서는 [README](../README.md)와 프로젝트 지침을 따른다.

## 검증 순서

15차의 시작점은 아래 두 검사다. 신규 등록 시 기준일별 포함 여부와 두 탭 충돌은 [15차 재현 예시](ROADMAP.md#15차-신규-거래)를 기반으로 추가 검증한다.

```bash
node --import tsx scripts/transfer_fee_check.ts
node --import tsx scripts/transaction_review_check.ts
```

관련 테스트를 먼저 실행하고, 코드 변경을 완료한 뒤에는 다음 순서로 검증한다. 오류가 발생하면 실패한 단계와 원인을 기록한다.

```bash
npx tsc --noEmit
npm test
npm run test:mcp
npm run test:recovery
npm run build
npm run test:mcp:http
```

- [복구 예행연습](RECOVERY.md)은 Node.js 24의 SQLite 백업 API와 합성 장부를 사용한다. 운영 연결 없이 별도 임시 DB에서 전체 복원과 단건 복구를 검증한다.
- HTTP 검사는 빌드 결과인 `.next/standalone/server.js`와 비어 있는 `127.0.0.1:38721` 포트가 필요하다. [HTTP 테스트](../scripts/http_mcp_check.ts)가 임시 DB와 로컬 인증 세션을 만든다. 실제 Google 로그인과 구분한다.
- 모바일 QA는 별도로 확인한다. 합성 장부에서 320·360·390px 화면의 잘림, 금액·날짜 입력, 두 탭 충돌, 읽기 실패 후 입력 보존 및 재시도 결과를 기록한다. 브라우저가 없는 환경에서 자동 검사만 통과한 경우 모바일 QA는 미확인으로 남긴다.
- **14차 인계 검증** · `c3d2457`의 독립 복제본에서 위 설치 및 검증 순서가 모두 통과했다. 레지스트리 연결이 지연돼 공개 패키지 캐시로 설치했다. 캐시가 완전할 때만 `npm ci --offline`을 사용할 수 있다. 이전 세션의 임시 파일, 브라우저 프로필, DB와 비밀값은 복제하지 않는다.
- [기존 MCP 검증 기록](MCP_VERIFICATION.md)은 과거 검증 범위다. 새 변경의 결과는 직접 확인한다. 운영 기본 주소를 쓰는 스크립트, 이관 도구, 복구 도구의 실제 적용 옵션은 일반 테스트에 포함하지 않는다.

## 프로젝트 에이전트

Claude Code에서 `/agents`로 프로젝트 역할을 확인한다. 필요한 역할만 사용하며, 독립적인 실행 환경이 없는 경우 같은 기준으로 직접 검토한다.

| 이전 역할 | Claude Code 정의 | 맡을 일 |
| --- | --- | --- |
| `transaction_review` | [transaction-review](../.claude/agents/transaction-review.md) | 잔액·수수료·원금·기준일 및 동시 수정 |
| `store_review` | [store-review](../.claude/agents/store-review.md) | 캐시, 갱신 순서, 실패 후 입력 보존 |
| `recurring` | [recurring](../.claude/agents/recurring.md) | 회계월, 반복 적용·해제와 롤백 |
| `qa` | [qa](../.claude/agents/qa.md) | 임시 DB 검사, 브라우저 검증과 재현 근거 |

## 진행표 갱신과 인계

1. [이슈 #10](https://github.com/wandp1990-pixel/lifewallet/issues/10)을 다시 읽고 처리한 항목 번호를 찾는다. 본문의 해당 `- [ ]`만 `- [x]`로 바꾼다. 여러 세션이 수정할 수 있으므로 로컬 사본 전체로 덮어쓰지 않는다. 저장 후 다시 읽어 결과를 확인한다.
2. 검증을 마쳤거나 기존 충족·해당 없음의 근거가 확인된 항목만 체크한다. 대기 중인 항목과 차수 완료 칸은 비워 둔다. PR에서 `Refs #10`을 사용하며 전체 31차가 끝나기 전에 이슈를 닫지 않는다.
3. 변경이 있으면 요청 범위에 맞춰 브랜치와 PR을 준비한다. 운영 배포 요청을 받으면 [DEPLOY.md](../DEPLOY.md)에 따라 병합한 버전, Production Ready, 운영 도메인과 실제 읽기 응답을 확인한다. 단순 push나 PR 병합을 배포로 기록하지 않는다.
4. 종료 시 아래 형식으로 댓글을 남긴다. 이슈를 편집할 수 없으면 체크하지 못한 번호와 댓글 초안을 명시한다. 보류 항목을 넘길 때는 해결 조건을 구체적으로 적는다.

```text
차수 / 처리한 번호 / 수정·기존 충족·해당 없음·보류
재현 조건과 결과 / 실행한 검사 / 미검증 범위
브랜치·PR·커밋 / 배포 상태 및 근거
남은 번호 / 다음 세션의 첫 행동
```
