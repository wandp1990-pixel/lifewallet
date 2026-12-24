# LifeWallet 15~31차 안정화 로드맵

**[GitHub 이슈 #10에서 진행 상황 확인 및 체크](https://github.com/wandp1990-pixel/lifewallet/issues/10)** · [Claude 시작 안내](../CLAUDE.md) · [환경 재현](HANDOFF.md)

이 문서는 범위와 검증 기준을 설명한다. **진행 상태는 이슈 #10 본문 한 곳에서만 관리한다.** 아래 번호는 이슈의 세부 항목 번호와 같다. 로컬 복제본만으로도 전체 범위를 확인할 수 있다.

## 시작 기준

- [14차 PR #9](https://github.com/wandp1990-pixel/lifewallet/pull/9)의 병합 커밋 [`c3d2457`](https://github.com/wandp1990-pixel/lifewallet/commit/c3d24574fe15b57cddc1f8dd89d85250ffa9d826)까지 운영 배포를 확인했다. **작업은 최신 `main`에서 시작**하고 이 커밋은 비교 기준으로만 사용한다.
- 14차는 거래 **수정** 두 화면에서 날짜·금액·유형·계좌·수수료 변경에 따른 예상 변동을 표시한다. 변경 전후 계좌의 `expected_balance_dates`와 원거래 `previous`를 저장 시 검증한다. 기준일이 바뀌면 입력을 보존하고 새 정보로 재검토한다.
- 15·16차는 확인된 개선 과제다. 17~31차는 검토 후보이며, 아래 우선순위는 검토 순서를 정하기 위한 참고다. 결함을 재현하지 못한 항목은 근거를 기록하고 불필요한 변경을 피한다.
- 인계 시 첫 항목은 **15.1**이다. 이후에는 이슈에서 진행 중인 차수와 첫 미완료 항목을 찾는다. 미처리 상태와 검증 결과가 다르면 최신 PR과 댓글을 대조한다.

## 차수 찾기

| 차수 | 범위 | 우선순위 | 구분 |
| --- | --- | --- | --- |
| 15 | [신규 거래](#15차-신규-거래) | 높음 | 확인된 개선 |
| 16 | [거래 삭제](#16차-거래-삭제) | 높음 | 확인된 개선 |
| 17 | [자산 관리](#17차-자산-관리) | 높음 | 검토 후보 |
| 18 | [대출 관리](#18차-대출-관리) | 높음 | 검토 후보 |
| 19 | [반복 거래](#19차-반복-거래) | 높음 | 검토 후보 |
| 20 | [통계와 리포트](#20차-통계와-리포트) | 높음 | 검토 후보 |
| 21 | [예산 관리](#21차-예산-관리) | 중간 | 검토 후보 |
| 22 | [저축 목표](#22차-저축-목표) | 중간 | 검토 후보 |
| 23 | [위시리스트](#23차-위시리스트) | 중간 | 검토 후보 |
| 24 | [데이터 동기화](#24차-데이터-동기화) | 높음 | 검토 후보 |
| 25 | [백업과 복구](#25차-백업과-복구) | 높음 | 검토 후보 |
| 26 | [인증과 개인정보](#26차-인증과-개인정보) | 높음 | 검토 후보 |
| 27 | [MCP 연동](#27차-mcp-연동) | 중간 | 검토 후보 |
| 28 | [성능](#28차-성능) | 중간 | 검토 후보 |
| 29 | [모바일 사용성과 접근성](#29차-모바일-사용성과-접근성) | 보통 | 검토 후보 |
| 30 | [유지보수성](#30차-유지보수성) | 보통 | 검토 후보 |
| 31 | [최종 종합 검증](#31차-최종-종합-검증) | 높음 | 최종 검증 |

## 진행 원칙

1. 사용량을 아끼기 위해 한 번에 한 차수와 필요한 파일만 읽는다. 이전 PR, 기존 테스트, 진행표의 근거를 먼저 확인한다. 아래 역할은 선택 사항이다.
2. 합성 데이터로 현재 동작을 재현하고 기대 결과와 비교한다. 변경이 필요하면 재현 사례를 회귀 테스트에 남기고 관련 코드만 수정한다.
3. 세부 항목을 검증한 뒤 이슈 본문에서 해당 칸을 체크한다. 기존 충족·해당 없음은 이유를 남긴다. 미검증·실패·보류는 미체크로 둔다. 점검 근거가 없으면 단순히 재현이 어렵다는 이유로 완료하지 않는다.
4. 차수마다 [검증 절차](HANDOFF.md#검증-순서)를 적용한다. 코드 변경은 관련 자동 검사와 모바일 QA 후 PR, 병합, 배포를 각각 요청받은 범위에서 진행한다. PR 본문에는 `Refs #10`과 항목 번호를 넣는다. 한 차수의 PR로 전체 이슈를 닫지 않는다.
5. 코드 변경은 병합과 운영 배포 검증까지 마친 후, 수정 불필요 판정은 점검 결과를 남긴 후 차수 완료를 체크한다. 승인 대기 중에는 로컬 검증과 운영 적용을 구분해 기록한다. 다음 세션에는 남은 번호와 첫 행동을 넘긴다.

아래 테스트 링크는 해당 차수에서 먼저 볼 기존 검사다. 각 검사가 모든 세부 항목을 이미 보장하지는 않는다. `http_mcp_check.ts`는 빌드 후 `npm run test:mcp:http`로 실행한다.

## 15차 신규 거래

**재현 예시** · 임시 계좌에 오늘 기준 잔액 100,000원을 설정하고 같은 날 10,000원 지출을 등록한다. 기본 등록은 거래를 저장하지만 이미 기준 잔액에 포함된 것으로 보고 잔액을 100,000원으로 유지한다. 실제로 기준 잔액을 확인한 뒤 발생한 지출이라면 90,000원이 맞다. 두 경우를 각각 초기화한 장부에서 비교한다.

기존 API는 `balance_included_asset_ids`로 이미 포함된 계좌를, `balance_excluded_asset_ids`로 별도 반영할 계좌를 받는다. 같은 계좌를 두 목록에 넣지 않는다. [기준일 규칙](WORK_MCP.md)을 읽고, 신규 등록에는 원거래가 없다는 점을 고려한다. 수정용 `previous`나 `expected_balance_dates`를 POST가 이미 지원한다고 가정하지 않는다. 일반 등록·반복 거래·위시리스트 분기와 요청 재전송 처리를 함께 확인한다.

- **15.1** 거래일이 계좌 기준일과 같거나 앞설 때 기준 잔액에 이미 포함됐는지 선택할 수 있게 한다.
- **15.2** 하단 입력창과 상세 등록 화면에 저장 전 계좌별 예상 변동과 예상 잔액을 표시한다.
- **15.3** 수입, 지출, 이체, 대출상환에서 저장된 잔액과 미리보기를 비교한다.
- **15.4** 이체는 출금·입금 계좌의 기준일과 포함 여부를 각각 적용한다. 한쪽만 반영되는 경우도 확인한다.
- **15.5** 이체 수수료는 출금액에 더하고, 상환 이자는 원금에서 분리해 부채 감소액을 검증한다.
- **15.6** 다른 탭에서 관련 기준일을 바꾸면 저장을 중단한다. 무관한 계좌의 변경은 구분한다.
- **15.7** 충돌 시 입력을 보존하고 최신 정보로 다시 계산한다. 조회 실패 시 재시도하고 사용자가 다시 저장할 때만 반영한다.
- **15.8** 반복 거래 적용 및 위시리스트 구매에서 충돌 시 완료 표시가 남지 않는지, 재시도 시 한 번만 기록되는지 확인한다.
- **15.9** 기존 등록 요청의 날짜 기본값과 MCP의 확인 절차, 동일 요청 재전송 동작을 보존한다.
- **15.10** 자동 테스트와 모바일 QA를 진행하고 두 탭에서 재현한 결과를 기록한다.
- **15.11** 변경이 있으면 PR과 병합 결과를 기록하고, 배포 승인 후 운영 버전과 도메인을 확인한다.

**관련 파일** · [AddTransactionSheet.tsx](../components/transaction/AddTransactionSheet.tsx) · [TransactionForm.tsx](../components/transaction/TransactionForm.tsx) · [TransactionBalancePreview.tsx](../components/transaction/TransactionBalancePreview.tsx) · [useTransactionEdit.tsx](../components/transaction/useTransactionEdit.tsx) · [app/api/transactions/route.ts](../app/api/transactions/route.ts) · [ledger-service.ts](../lib/ledger-service.ts) · [finance.ts](../lib/finance.ts)

**먼저 볼 검사** · [transaction_review](../scripts/transaction_review_check.ts) · [transfer_fee](../scripts/transfer_fee_check.ts) · [recurring_template](../scripts/recurring_template_check.ts) · [wishlist](../scripts/wishlist_check.ts) · [ledger_mcp](../scripts/ledger_mcp_check.ts)

**필요한 역할** · transaction-review · store-review · qa

## 16차 거래 삭제

**재현 예시** · 두 계좌에 모두 반영된 100,000원 이체에 수수료 500원이 있다. 삭제하면 출금 계좌에는 100,500원이 돌아오고 입금 계좌에서는 100,000원이 빠진다. 현재 확인창에는 거래액만 표시된다. 한 계좌가 이미 기준 잔액에 포함된 경우에는 그 계좌의 변동만 0원이다.

삭제 전에는 거래에 저장된 `balance_effects`를 우선 확인한다. 부채는 화면에서 양수로 표시되므로 내부 부호를 그대로 보여 주지 않는다. 위시리스트의 자동 복원 여부는 연결 관계와 기존 정책을 확인한 뒤 판단한다.

- **16.1** 삭제 확인창에서 계좌별 예상 변동과 삭제 후 잔액을 보여준다. 취소하면 데이터가 그대로인지 확인한다.
- **16.2** 기준 잔액에 포함된 거래는 변동 없음으로 안내한다. 기준일 이전에 별도로 반영된 거래는 실제 반영분만 되돌린다.
- **16.3** 이체 삭제 시 출금 계좌의 원금과 수수료, 입금 계좌의 원금이 각각 정확히 복원되는지 확인한다.
- **16.4** 상환 삭제 시 결제 계좌에는 원리금이 돌아오고 대출 부채는 원금만큼 늘어나는지 확인한다.
- **16.5** 삭제 확인 중 다른 탭에서 원거래나 기준일을 바꾸면 기존 안내와 실제 결과가 달라지는지 확인하고 필요한 경우 재확인을 받는다.
- **16.6** 반복 거래 삭제 후 해당 회계월의 재적용 가능 여부와 중복 방지를 검증한다.
- **16.7** 위시리스트 구매 거래 삭제 후 완료 상태와 재구매 흐름을 확인한다. 자동 복원 정책이 불분명하면 결정 사항을 남긴다.
- **16.8** 중복 클릭, 응답 유실 후 동일 요청 재전송, 저장 실패 시 거래와 잔액의 원자성을 검증한다.
- **16.9** 모바일 삭제창·접근성과 자동 회귀 테스트를 확인한다.
- **16.10** 거래 등록→수정→삭제를 통합 검증한다. 예상·실제 잔액, 앱·MCP, 두 탭과 네트워크 장애, 화면 폭 320·360·390px를 포함한다.
- **16.11** 변경이 있으면 PR과 병합 결과를 기록하고, 배포 승인 후 운영 버전과 도메인을 확인한다.

**관련 파일** · [useTransactionDelete.tsx](../components/transaction/useTransactionDelete.tsx) · [ConfirmDialog.tsx](../components/ui/ConfirmDialog.tsx) · [app/api/transactions/[id]/route.ts](../app/api/transactions/%5Bid%5D/route.ts) · [ledger-service.ts](../lib/ledger-service.ts) · [finance.ts](../lib/finance.ts)

**먼저 볼 검사** · [transaction_review](../scripts/transaction_review_check.ts) · [recurring_reapply](../scripts/recurring_reapply_check.ts) · [wishlist](../scripts/wishlist_check.ts) · [ledger_mcp](../scripts/ledger_mcp_check.ts)

**필요한 역할** · transaction-review · recurring · qa

## 17차 자산 관리

- **17.1** 잔액 재설정 전후로 기준일 당일·이전·이후 거래가 한 번씩 처리되는지 확인한다.
- **17.2** 기준일을 앞뒤로 이동해 현재 잔액, 과거 이력, 부채 부호 및 명시적 반영 설정을 비교한다.
- **17.3** 자산 삭제 또는 숨김 시 과거 거래 보존, 반복 거래, 기본 계좌와 저축 목표 연결 상태를 확인한다.

**관련 파일** · [AssetForm.tsx](../components/assets/AssetForm.tsx) · [app/api/assets/[id]/route.ts](../app/api/assets/%5Bid%5D/route.ts) · [assetHistory.ts](../lib/assetHistory.ts) · [ledger-service.ts](../lib/ledger-service.ts)

**먼저 볼 검사** · [assets_round4](../scripts/assets_round4_check.ts) · [asset_edit](../scripts/asset_edit_check.ts) · [asset_delete](../scripts/asset_delete_check.ts)

**필요한 역할** · transaction-review · store-review

## 18차 대출 관리

- **18.1** 대출 실행과 상환의 원금·이자·예금 잔액·남은 부채를 같은 예제로 대조한다.
- **18.2** 부분·중도·전액 상환과 초과 입력, 이자만 지급한 경우의 경계값을 확인한다.
- **18.3** 기준일 전후의 상환을 수정하거나 삭제해 잔여 부채와 예상 상환 정보가 일치하는지 확인한다.

**관련 파일** · [finance.ts](../lib/finance.ts) · [ledger-service.ts](../lib/ledger-service.ts) · [transactionFields.ts](../components/transaction/transactionFields.ts)

**먼저 볼 검사** · [transfer_fee](../scripts/transfer_fee_check.ts) · [transaction_review](../scripts/transaction_review_check.ts) · [ledger_mcp](../scripts/ledger_mcp_check.ts)

**필요한 역할** · transaction-review

## 19차 반복 거래

- **19.1** 동시에 두 번 적용하거나 응답을 잃고 다시 시도해도 한 회계월에 한 번만 기록되는지 확인한다.
- **19.2** 28~31일 말일, 2월과 윤년, 연도 전환, 회계월 시작일 변경을 비교한다.
- **19.3** 템플릿 변경·비활성화, 거래일 이동·삭제·재적용 후 적용 월과 연결 정보가 일치하는지 확인한다.

**관련 파일** · [recurring.ts](../lib/recurring.ts) · [application.ts](../app/api/recurring/application.ts) · [app/api/recurring/[id]/apply/route.ts](../app/api/recurring/%5Bid%5D/apply/route.ts) · [ledger-service.ts](../lib/ledger-service.ts)

**먼저 볼 검사** · [recurring](../scripts/recurring_check.ts) · [recurring_reapply](../scripts/recurring_reapply_check.ts) · [recurring_date](../scripts/recurring_date_check.ts) · [recurring_template](../scripts/recurring_template_check.ts)

**필요한 역할** · recurring · qa

## 20차 통계와 리포트

- **20.1** 동일 기간과 필터로 거래 원장, 통계, 월간 리포트 합계를 대조한다.
- **20.2** 이체, 수수료, 상환 원금과 이자, 제외 분류가 각 지표에 한 번만 포함되는지 확인한다.
- **20.3** 기간 경계, 빈 달, 전월 금액이 0인 경우, 과거 잔액 산출 불가 시 표시와 리포트 갱신을 확인한다.

**관련 파일** · [statistics.ts](../lib/statistics.ts) · [report.ts](../lib/report.ts) · [period.ts](../app/api/report/period.ts) · [StatisticsView.tsx](../components/statistics/StatisticsView.tsx)

**먼저 볼 검사** · [statistics](../scripts/statistics_check.ts) · [period](../scripts/period_check.ts) · [report_spec](../scripts/report_spec_check.ts) · [ai_report](../scripts/ai_report_check.ts)

**필요한 역할** · transaction-review · qa

## 21차 예산 관리

- **21.1** 이월액과 초과 지출, 제외 항목, 월 경계에서의 예산 잔여액을 대조한다.
- **21.2** 두 탭에서 수정하거나 저장에 실패한 경우 설정과 화면이 일치하는지 확인한다.

**관련 파일** · [budget.ts](../lib/budget.ts) · [app/api/budget/route.ts](../app/api/budget/route.ts) · [BudgetSettings.tsx](../components/statistics/BudgetSettings.tsx)

**먼저 볼 검사** · [budget_save](../scripts/budget_save_check.ts) · [statistics](../scripts/statistics_check.ts)

**필요한 역할** · store-review

## 22차 저축 목표

- **22.1** 목표 금액과 기한을 바꾼 뒤 달성률, 초과 달성 및 남은 금액을 검증한다.
- **22.2** 연결 자산의 변경·숨김·삭제 후 집계와 화면이 갱신되는지 확인한다.

**관련 파일** · [savings.ts](../lib/savings.ts) · [app/api/savings/[id]/route.ts](../app/api/savings/%5Bid%5D/route.ts) · [SavingsGoalCard.tsx](../components/savings/SavingsGoalCard.tsx)

**먼저 볼 검사** · [savings](../scripts/savings_check.ts) · [asset_delete](../scripts/asset_delete_check.ts)

**필요한 역할** · store-review

## 23차 위시리스트

- **23.1** 구매 완료, 취소, 재구매 및 연결 지출의 생성·수정·삭제에 따른 상태를 비교한다.
- **23.2** 두 탭, 실패, 재전송에서 중복 지출이 없고 구매 표시와 실제 거래가 함께 저장되거나 함께 취소되는지 확인한다.

**관련 파일** · [useWishlistMutation.ts](../components/wishlist/useWishlistMutation.ts) · [app/api/wishlist/[id]/route.ts](../app/api/wishlist/%5Bid%5D/route.ts) · [app/api/transactions/route.ts](../app/api/transactions/route.ts)

**먼저 볼 검사** · [wishlist](../scripts/wishlist_check.ts) · [transaction_review](../scripts/transaction_review_check.ts)

**필요한 역할** · transaction-review · store-review

## 24차 데이터 동기화

- **24.1** 변경 뒤 거래·자산·통계·예산 캐시가 필요한 범위에서 갱신되는지 확인한다.
- **24.2** 느린 이전 응답, 다중 탭 수정, 부분 조회 실패, 오프라인 후 재접속에서 입력 손실과 오래된 값의 덮어쓰기를 검증한다.
- **24.3** 저장 응답 유실 후 동일 요청 재시도와 사용자가 새로 등록한 동일 금액 거래를 구분한다.

**관련 파일** · [store.tsx](../lib/store.tsx) · [store-load.ts](../lib/store-load.ts) · [ledger-cache.ts](../lib/ledger-cache.ts) · [use-ledger-request.ts](../lib/use-ledger-request.ts) · [SWRProvider.tsx](../components/SWRProvider.tsx)

**먼저 볼 검사** · [store](../scripts/store_check.ts) · [ledger_list](../scripts/ledger_list_check.ts) · [transaction_review](../scripts/transaction_review_check.ts)

**필요한 역할** · store-review · qa

## 25차 백업과 복구

- **25.1** 현재 백업·복원 범위, 빠진 데이터와 복원 전제 조건을 확인한다. 단건 복구와 전체 복구를 구별한다.
- **25.2** 합성 장부와 분리된 복구용 DB에서만 복원 예행연습을 한다. 원본 보존과 실패 시 되돌리는 절차를 기록한다.
- **25.3** 복구 전후의 건수, 계좌별 잔액, 연결 정보와 중복 요청을 대조하고 검증하지 못한 범위를 명시한다.

**관련 파일** · [restore_ledger_transaction.ts](../scripts/restore_ledger_transaction.ts) · [ledger-service.ts](../lib/ledger-service.ts) · [WORK_MCP.md](../docs/WORK_MCP.md)

**먼저 볼 검사** · [ledger_mcp](../scripts/ledger_mcp_check.ts) · [asset_delete](../scripts/asset_delete_check.ts)

**필요한 역할** · transaction-review · qa

## 26차 인증과 개인정보

- **26.1** 로컬 테스트 계정으로 소유자, 비인증, 만료 세션과 읽기 전용 권한의 접근 범위를 확인한다.
- **26.2** 로그아웃과 캐시 처리, 오류 메시지, 로그, 보고서와 공유 자료에서 개인 데이터와 비밀값 노출 가능성을 검토한다.

**관련 파일** · [work-auth-config.ts](../lib/work-auth-config.ts) · [ledger-api.ts](../lib/ledger-api.ts) · [proxy.ts](../proxy.ts) · [app/api/mcp/route.ts](../app/api/mcp/route.ts)

**먼저 볼 검사** · [work_oauth](../scripts/work_oauth_check.ts) · [http_mcp](../scripts/http_mcp_check.ts)

**필요한 역할** · qa

## 27차 MCP 연동

- **27.1** 같은 합성 장부에서 앱과 MCP의 등록·조회·수정·삭제 후 잔액, 합계와 날짜를 비교한다.
- **27.2** 기준일 포함 확인, 단위와 부호, 권한 범위, 중복 요청 및 오류 응답의 계약을 확인한다.

**관련 파일** · [work-tools.ts](../lib/work-tools.ts) · [ledger-service.ts](../lib/ledger-service.ts) · [app/api/mcp/route.ts](../app/api/mcp/route.ts) · [WORK_MCP.md](../docs/WORK_MCP.md)

**먼저 볼 검사** · [work_mcp](../scripts/work_mcp_check.ts) · [ledger_mcp](../scripts/ledger_mcp_check.ts) · [work_oauth](../scripts/work_oauth_check.ts) · [http_mcp](../scripts/http_mcp_check.ts)

**필요한 역할** · transaction-review · qa

## 28차 성능

- **28.1** 합성 거래 수와 측정 환경을 기록하고 첫 로딩, 월 전환, 검색·필터의 응답 시간 및 요청 수를 측정한다.
- **28.2** 중복 요청과 불필요한 렌더링을 찾고 병목이 확인된 경우에만 동일 조건에서 변경 전후를 비교한다.

**관련 파일** · [ledger-list.ts](../lib/ledger-list.ts) · [store-load.ts](../lib/store-load.ts) · [app/api/transactions/route.ts](../app/api/transactions/route.ts) · [ListTab.tsx](../components/ledger/ListTab.tsx)

**먼저 볼 검사** · [ledger_list](../scripts/ledger_list_check.ts) · [store](../scripts/store_check.ts)

**필요한 역할** · store-review · qa

## 29차 모바일 사용성과 접근성

- **29.1** 320·360·390px에서 숫자 키패드, 긴 금액, 스크롤 및 하단 저장 버튼의 가림과 잘림을 확인한다.
- **29.2** 모달 초점 이동·복귀, 화면 읽기용 이름, 오류 안내, 터치 영역과 명암을 확인한다. 실기기와 에뮬레이션 결과를 구분한다.

**관련 파일** · [AppLayout.tsx](../components/layout/AppLayout.tsx) · [AddTransactionSheet.tsx](../components/transaction/AddTransactionSheet.tsx) · [ConfirmDialog.tsx](../components/ui/ConfirmDialog.tsx)

**먼저 볼 검사** · [transaction_input](../scripts/transaction_input_check.ts) · [transfer_fee](../scripts/transfer_fee_check.ts)

**필요한 역할** · qa

## 30차 유지보수성

- **30.1** 양쪽 편집기와 서버에 중복된 계산·검증, 공통 함수, 타입과 모듈 경계를 검토한다.
- **30.2** 동작 차이나 유지보수 비용이 확인된 부분만 작은 범위로 정리하고 기존 공개 계약과 회귀 결과를 비교한다.

**관련 파일** · [finance.ts](../lib/finance.ts) · [types.ts](../lib/types.ts) · [transactionFields.ts](../components/transaction/transactionFields.ts) · [ledger-service.ts](../lib/ledger-service.ts)

**먼저 볼 검사** · [transfer_fee](../scripts/transfer_fee_check.ts) · [transaction_review](../scripts/transaction_review_check.ts) · [store](../scripts/store_check.ts)

**필요한 역할** · transaction-review · store-review

## 31차 최종 종합 검증

- **31.1** 15~30차의 처리 근거, 보류 사유, 남은 위험 및 후속 작업을 점검한다.
- **31.2** 깨끗한 복제본과 임시 DB에서 타입 검사, 전체 자동 테스트, MCP, 프로덕션 빌드와 HTTP 통합 검증을 실행한다.
- **31.3** 거래·자산·대출·반복 거래·통계의 통합 시나리오를 재검증하고 다중 탭, 네트워크 장애, 모바일 결과를 비교한다.
- **31.4** 배포가 승인된 변경은 병합 커밋과 운영 배포, 도메인, 로그인 및 읽기 전용 응답을 확인하고 운영 데이터 변경 없이 결과를 기록한다.

**관련 파일** · [package.json](../package.json) · [MCP_VERIFICATION.md](../docs/MCP_VERIFICATION.md) · [DEPLOY.md](../DEPLOY.md)

**먼저 볼 검사** · [transaction_review](../scripts/transaction_review_check.ts) · [ledger_mcp](../scripts/ledger_mcp_check.ts) · [http_mcp](../scripts/http_mcp_check.ts)

**필요한 역할** · qa
