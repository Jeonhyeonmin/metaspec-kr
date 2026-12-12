import pathlib, re, sys
posts = sorted(pathlib.Path('src/content/posts').glob('*.md'))
failed = []
for path in posts:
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
    print(f"{path.name}: {score}점")
    if score < 75:
        failed.append(path.name)
if failed:
    print('품질 기준 미달:', ', '.join(failed))
    sys.exit(1)
print(f'전체 {len(posts)}편 검수 통과')
