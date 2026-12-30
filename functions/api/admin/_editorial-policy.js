/* 생성 파일 — 직접 고치지 마세요.
   원본은 src/data/editorial-policy.json 하나입니다. 정책을 바꿀 때는
   JSON을 고치고 이 파일을 다시 생성하세요. scripts/check_prompt_sync.py가
   JSON과 이 파일이 같은지 검사합니다.
   JSON import 속성 구문은 Cloudflare Pages의
   wrangler/esbuild가 파싱하지 못해 배포가 실패하므로, Functions는
   이 생성 모듈을 읽습니다. */
const EDITORIAL_POLICY = {
  "approval": {
    "auto_publish": false,
    "human_approval_required": true,
    "leak_auto_publish": false
  },
  "body_chars": {
    "categories": [
      "게임 소식",
      "게임 리뷰",
      "트렌드",
      "유출 검증"
    ],
    "max": null,
    "min": 3000,
    "target_max": null,
    "target_min": 3500,
    "brief": {
      "min": 400,
      "max": 700,
      "source_word_limit": 150
    }
  },
  "quality": {
    "gate35_publish_min": 30,
    "gate35_revise_min": 25,
    "pass_score": 80,
    "revise_score": 65,
    "weights": {
      "context_interpretation": 10,
      "factual_accuracy": 25,
      "information_depth": 20,
      "logic_structure": 15,
      "natural_style": 15,
      "readability": 10,
      "seo_quality": 5
    }
  },
  "research": {
    "min_linked_facts": 2,
    "min_single_source_extracted_chars": 1000,
    "min_total_extracted_chars": 6000,
    "rss_summary_only_longform": false
  },
  "version": "editorial-policy-v2"
};
export default EDITORIAL_POLICY;
