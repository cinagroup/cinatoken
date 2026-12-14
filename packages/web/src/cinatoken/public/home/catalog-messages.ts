/* Copyright (C) 2023-2026 CinaGroup. SPDX-License-Identifier: AGPL-3.0-or-later */
const en = {
	title: 'Published models',
	compare: 'Compare models',
	rate: 'Catalog prices · {{currency}} per million tokens',
	tiers: 'View tiered pricing',
	context: '{{size}} context',
	example: 'Make your first request',
	intro:
		'Select a model and protocol. Set CINATOKEN_API_KEY in your shell, then run the example.',
	protocol: 'Protocol',
	usage: 'Check your costs',
	costs:
		'Find a call by request ID in Activity to see its token counts and final charge.',
	note: 'Estimate at catalog prices. Routing, caching and time of use can affect your final charge.',
	estimate: 'Example cost',
	tokens: '{{value}} tokens',
	activity: 'View activity',
	admin: 'Gateway setup and deployment',
}
export const catalogMessages = {
	en,
	zh: {
		title: '已发布模型',
		compare: '对比模型',
		rate: '目录价 · {{currency}} / 百万 Token',
		tiers: '查看分档价格',
		context: '{{size}} 上下文',
		example: '发送第一条请求',
		intro:
			'选择模型和协议，在终端设置环境变量 CINATOKEN_API_KEY，然后运行示例。',
		protocol: '协议',
		usage: '核对调用费用',
		costs: '在活动记录中按请求 ID 查找每次调用，核对 Token 用量和最终扣费。',
		note: '示例按目录价估算。实际费用受路由、缓存命中和调用时段影响。',
		estimate: '示例费用',
		tokens: '{{value}} Token',
		activity: '查看活动记录',
		admin: '网关配置与部署',
	},
	ja: {
		title: '公開モデル',
		compare: 'モデルを比較',
		rate: 'カタログ料金 · {{currency}} / 100万トークン',
		tiers: '段階別料金を見る',
		context: 'コンテキスト {{size}}',
		example: '最初のリクエストを送る',
		intro:
			'モデルとプロトコルを選び、端末で環境変数 CINATOKEN_API_KEY を設定してから例を実行します。',
		protocol: 'プロトコル',
		usage: '利用料金を確認',
		costs:
			'アクティビティでリクエスト ID を検索すると、トークン数と確定料金を確認できます。',
		note: 'カタログ料金での試算です。実際の料金は経路、キャッシュ、利用時間帯によって変わります。',
		estimate: '料金の例',
		tokens: '{{value}} トークン',
		activity: 'アクティビティを見る',
		admin: 'ゲートウェイの設定とデプロイ',
	},
	ko: {
		title: '공개 모델',
		compare: '모델 비교',
		rate: '카탈로그 요금 · 토큰 100만 개당 {{currency}}',
		tiers: '구간별 요금 보기',
		context: '컨텍스트 {{size}}',
		example: '첫 요청 보내기',
		intro:
			'모델과 프로토콜을 선택하고 터미널에서 CINATOKEN_API_KEY 환경 변수를 설정한 후 예제를 실행하세요.',
		protocol: '프로토콜',
		usage: '호출 비용 확인',
		tokens: '{{value}} 토큰',
		costs:
			'활동 기록에서 요청 ID를 검색해 토큰 사용량과 최종 청구액을 확인하세요.',
		note: '카탈로그 요금 기준 예시입니다. 실제 요금은 경로, 캐시, 사용 시간대에 따라 달라질 수 있습니다.',
		estimate: '예상 비용',
		activity: '활동 기록 보기',
		admin: '게이트웨이 설정 및 배포',
	},
} satisfies Record<'en' | 'zh' | 'ja' | 'ko', typeof en>
