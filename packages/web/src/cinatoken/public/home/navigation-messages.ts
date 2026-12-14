/* Copyright (C) 2023-2026 CinaGroup. SPDX-License-Identifier: AGPL-3.0-or-later */
const en = {
	search: 'Search models',
	rankings: 'Rankings',
	chat: 'Chat',
	preferences: 'Language, appearance and account',
	menu: 'Navigation and preferences',
}

export const navigationMessages = {
	en,
	zh: {
		search: '搜索模型',
		rankings: '排行',
		chat: '聊天',
		preferences: '语言、主题和账户',
		menu: '导航和偏好设置',
	},
	ja: {
		search: 'モデルを検索',
		rankings: 'ランキング',
		chat: 'チャット',
		preferences: '言語、外観とアカウント',
		menu: 'ナビゲーションと設定',
	},
	ko: {
		search: '모델 검색',
		rankings: '순위',
		chat: '채팅',
		preferences: '언어, 테마 및 계정',
		menu: '탐색 및 환경설정',
	},
} satisfies Record<'en' | 'zh' | 'ja' | 'ko', typeof en>
