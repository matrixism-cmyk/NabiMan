# 부가 프로그램 빌드 조리법

NabiMan이 선택 설치로 배포하는 제3자 프로그램(tmux, socat, sshpass, rhwp, Noto CJK KR 글꼴)을
어떤 원본에서 어떻게 빌드했는지 적은 조리법과 빌드 스크립트입니다. 각 프로그램의 라이선스는
해당 묶음 안의 `LICENSES/`와 `SOURCE.txt`에 있고, GPL 프로그램(socat, sshpass)의 원본 소스는
[`addons` 릴리스](https://github.com/matrixism-cmyk/NabiMan/releases/tag/addons)에 함께 올라 있습니다.

- `packaging/addons/<이름>/`: 원본 주소와 체크섬, 빌드 스크립트, 적용한 패치
- `packaging/addons/musl/`: 정적 빌드에 쓴 C 라이브러리와 패치
- `scripts/build-addon.sh`, `scripts/check-addon-compat.sh`: 조리법을 실행하고 결과를 점검하는 도구

이 폴더는 제3자 프로그램의 빌드 방법만 담고 있습니다. NabiMan 자체의 소스 코드는 공개하지 않습니다.
