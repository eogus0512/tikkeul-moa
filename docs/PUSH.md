# GitHub에 올리는 법

이 폴더는 이미 git 저장소로 초기화되어 있고, 첫 커밋까지 되어 있습니다.
원격 저장소만 연결해서 push하면 끝입니다.

## 1. GitHub에서 빈 저장소 만들기

https://github.com/new 에서

- **Repository name**: `tikkeul-moa`
- **Public** 선택 (무료 플랜은 공개 저장소에서만 Pages 무료 호스팅이 됩니다)
- **Add a README file**, **.gitignore**, **license** 는 **모두 체크 해제**
  (이미 이 저장소에 들어있어서, 체크하면 충돌납니다)

**Create repository** 클릭.

## 2. push

터미널에서 이 폴더로 이동한 뒤:

```bash
git remote add origin https://github.com/eogus0512/tikkeul-moa.git
git push -u origin main
```

비밀번호를 물어보면 GitHub 계정 비밀번호가 아니라 **Personal Access Token**을 넣어야 합니다.
https://github.com/settings/tokens 에서 `repo` 권한으로 하나 만들어 쓰거나,
[GitHub CLI](https://cli.github.com/)를 설치했다면 `gh auth login` 한 번이면 됩니다.

> GitHub CLI가 있다면 1~2단계를 한 줄로 끝낼 수 있습니다:
> ```bash
> gh repo create tikkeul-moa --public --source=. --remote=origin --push
> ```

## 3. GitHub Pages 켜기 (최초 1회)

저장소 페이지에서 **Settings → Pages → Build and deployment → Source** 를
**GitHub Actions** 로 변경합니다.

그러면 `.github/workflows/deploy.yml` 이 실행되면서 `public/` 폴더가 배포됩니다.
**Actions** 탭에서 진행 상황을 볼 수 있고, 보통 1~2분이면 끝납니다.

완료되면 주소는 이렇습니다:

```
https://eogus0512.github.io/tikkeul-moa/
```

## 4. 커밋 작성자 정보 바꾸기 (선택)

현재 이 저장소의 커밋 작성자는 `eogus0512 <eogus0512@gmail.com>` 으로 되어 있습니다.
다른 이름/이메일을 쓰고 싶다면:

```bash
git config user.name "쓰고 싶은 이름"
git config user.email "쓸 이메일@example.com"
```

이미 만들어진 첫 커밋의 작성자까지 바꾸려면:

```bash
git commit --amend --reset-author --no-edit
```

## 이후 작업 흐름

```bash
# 코드 수정 후
git add -A
git commit -m "무엇을 바꿨는지"
git push
```

push하면 Actions가 자동으로 다시 배포합니다. 별도로 할 일이 없습니다.
