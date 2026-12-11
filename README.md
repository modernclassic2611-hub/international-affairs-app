# 국제정세 앱 배포 묶음

- `docs/` : 사용자가 보는 앱(키 입력 없음). GitHub Pages로 게시합니다. `data.json`은 서버가 만든 최신 결과입니다.
- `server/` : 운영자 키로 업데이트하는 프로그램(`update.mjs`)과 전체 기능 앱(`admin.html`).
- `.github/workflows/update.yml` : 매일 06:00·15:00(한국 시간)에 자동 실행. 수동 실행 때 국가 이름을 넣으면 국가참고자료를 만듭니다.

## 처음 한 번 설정
1. GitHub에 이 폴더 내용을 새 저장소로 올립니다(공개 저장소여야 무료 Pages가 됩니다. 키는 공개되지 않습니다).
2. 저장소 Settings > Secrets and variables > Actions > New repository secret: 이름 `GEMINI_API_KEY`, 값에 운영자 Gemini 키.
3. Settings > Pages > Source: Deploy from a branch, Branch: `main`, 폴더 `/docs`.
4. Actions 탭 > 업데이트 > Run workflow 로 첫 업데이트를 실행합니다.
5. 사용자에게 Pages 주소(https://아이디.github.io/저장소이름/)를 알려 줍니다. 휴대폰에서는 "홈 화면에 추가"로 앱처럼 설치됩니다.

## 국가참고자료 만들기
Actions > 업데이트 > Run workflow > 국가 이름 입력(예: 폴란드) > Run. 약 2~5분 뒤 앱의 국가참고자료 탭에 나타납니다.

## 관심 키워드
`server/config.json`의 `keywords`에 쉼표로 넣으면 다음 업데이트부터 검색에 반영됩니다.

## 참고
- GitHub 예약 실행은 몇 분~수십 분 늦게 시작될 수 있습니다.
- 비용은 운영자 키 사용분만 나옵니다(하루 2회 업데이트 기준, 유료 등급 월 약 $5~10 추정). 사용자 수와 무관합니다.
