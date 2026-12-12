# NabiMan

서버를 웹에서 관리하는 도구입니다. 이 저장소는 **설치 파일 배포용**이며 소스 코드는 포함하지 않습니다.

## 설치 (Linux x86_64 · aarch64)

```bash
curl -fsSLO https://github.com/matrixism-cmyk/NabiMan/releases/latest/download/install.sh
sudo bash install.sh --install-deps
```

`install.sh`는 반드시 릴리스에 붙은 것을 쓰세요. 그 안에 서명 공개 키가 들어 있고, 받은 패키지의 서명을 확인한 뒤 설치합니다.
사용할 수 있는 옵션은 `bash install.sh --help`로 볼 수 있습니다.

## 받은 파일 직접 확인하기

모든 릴리스 파일에는 [minisign](https://jedisct1.github.io/minisign/) 서명(`.minisig`)이 붙어 있습니다.
공개 키는 [`docs/release/nabiman-release.pub`](docs/release/nabiman-release.pub)입니다.

```bash
minisign -Vm nabiman-linux-x86_64.tar.gz -p nabiman-release.pub
minisign -Vm install.sh -p nabiman-release.pub
```

## 업데이트

설치된 서버에서 `sudo nabiman-update`를 실행하거나, 화면의 **시스템 → 업데이트**를 씁니다.

## 부가 프로그램

문서 미리보기, 직렬 포트 연결 등에 쓰는 제3자 프로그램은 설치 뒤 **모듈 센터**에서 받아 설치합니다.
묶음은 [`addons` 릴리스](https://github.com/matrixism-cmyk/NabiMan/releases/tag/addons)에 서명과 함께 올라 있고,
빌드 조리법은 [`third-party-build/`](third-party-build/)에 있습니다.

## 라이선스

NabiMan은 [NabiMan Proprietary License](LICENSE)를 따릅니다. 패키지에 들어 있는 제3자 구성요소의 라이선스는
패키지 안의 `THIRD_PARTY_LICENSES.md`와 릴리스의 `*.licenses.json`에 있습니다.
