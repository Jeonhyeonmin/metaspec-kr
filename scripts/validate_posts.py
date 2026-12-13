import pathlib, re, sys

# 발행 기사와 검토 대기 초안을 모두 검사한다.
# - src/content/posts: status가 없거나 published여야 한다 (기존 기사 보존).
# - content/drafts/pending-review: status가 pending_review여야 한다.
groups = [
    (sorted(pathlib.Path('src/content/posts').glob('*.md')), 'published'),
    (sorted(pathlib.Path('content/drafts/pending-review').glob('*.md')), 'pending_review'),
]
failed = []
total = 0
for posts, expected_status in groups:
    for path in posts:
        total += 1
        text = path.read_text(encoding='utf-8', errors='replace')
        score = 100
        for field in ['title:', 'pubDate:', 'description:']:
            if field not in text:
                score -= 25
        title = re.search(r'title:\s*"?([^"\n]+)', text)
        if title and not (10 <= len(title.group(1)) <= 70):
            score -= 10
        body = text.split('---', 2)[-1]
        if len(re.sub(r'\s', '', body)) < 800:
            score -= 20
        if '##' not in body:
            score -= 10
        if any(p in text for p in ['TODO', 'TBD', '작성 중', '[내용 입력]', '\ufffd']):
            score -= 30
        if '![]()' in text:
            score -= 10
        status = re.search(r'^status:\s*"?([^"\n]+)', text, re.M)
        status_value = status.group(1).strip() if status else 'published'
        if status_value != expected_status:
            print(f"{path}: status={status_value} (기대값 {expected_status})")
            score = 0
        print(f"{path}: {score}점")
        if score < 75:
            failed.append(str(path))
if failed:
    print('품질 기준 미달:', ', '.join(failed))
    sys.exit(1)
print(f'전체 {total}편 검수 통과')
