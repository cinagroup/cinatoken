/* Copyright (C) 2023-2026 CinaGroup. SPDX-License-Identifier: AGPL-3.0-or-later */
const en = {
	key: 'Select the billing key. Its limits apply. CinaSeek will never receive its secret.',
	title: 'CinaSeek access',
	scope:
		'Allow {{origin}} to read your account balance, budget and recent usage in {{workspace}} for 30 days.',
	notice:
		'Only approve a request you started. You can revoke access here at any time.',
	chat: 'Also allow paid chat requests in this workspace. Each model request is billed separately, including follow-ups for tools and context compression.',
	approve: 'Approve and return to CinaSeek',
	revoke: 'Revoke access',
	expired:
		'This request has expired or was already used. Start again from CinaSeek.',
	until: 'Expires {{date}}',
	pending: 'Waiting for confirmation',
	active: 'Connected',
	read: 'Read only',
	paid: 'Paid chat enabled',
	error:
		'Unable to verify this connection. Refresh the page and check your current account and workspace.',
}
const zh: typeof en = {
	key: '选择用于计费的密钥。调用受该密钥限额约束，密钥原文不会传给 CinaSeek。',
	title: 'CinaSeek 授权',
	scope:
		'允许 {{origin}} 在 30 天内查看你的账户余额、预算和「{{workspace}}」工作区的近期用量。',
	notice: '仅确认你本人发起的请求。你可以随时在此撤销授权。',
	chat: '同时允许该工作区的付费对话。每次模型请求单独计费，工具续轮和上下文压缩也可能产生费用。',
	approve: '授权并返回 CinaSeek',
	revoke: '撤销授权',
	expired: '请求已过期或已使用，请在 CinaSeek 重新发起关联。',
	until: '有效期至 {{date}}',
	pending: '等待确认',
	active: '已关联',
	read: '只读',
	paid: '已允许付费对话',
	error: '无法验证此次关联。请刷新页面并核对当前账户和工作区。',
}
const ja: typeof en = {
	key: '課金に使用するキーを選択してください。キーの上限が適用され、秘密鍵は CinaSeek に送信されません。',
	title: 'CinaSeek へのアクセス許可',
	scope:
		'{{origin}} にアカウントの残高、予算と「{{workspace}}」の最近の使用量の閲覧を30日間許可します。',
	notice:
		'ご自身で開始した場合のみ承認してください。許可はここでいつでも取り消せます。',
	chat: 'このワークスペースでの有料チャットも許可する。ツール利用後の追加リクエストや文脈の圧縮を含め、モデルへのリクエストごとに課金されます。',
	approve: '承認して CinaSeek に戻る',
	revoke: '許可を取り消す',
	expired: '期限切れか使用済みです。CinaSeek から再度お試しください。',
	until: '期限 {{date}}',
	pending: '確認待ち',
	active: '接続済み',
	read: '読み取りのみ',
	paid: '有料チャットを許可',
	error:
		'接続を確認できません。ページを更新し、アカウントとワークスペースを確認してください。',
}
const ko: typeof en = {
	key: '결제에 사용할 키를 선택하세요. 이 키의 한도가 적용되며 비밀 키는 CinaSeek으로 전송되지 않습니다.',
	title: 'CinaSeek 접근 권한',
	scope:
		'{{origin}}에서 30일 동안 계정 잔액, 예산과 {{workspace}}의 최근 사용량을 확인하도록 허용합니다.',
	notice:
		'직접 시작한 요청만 승인하세요. 언제든지 여기에서 권한을 취소할 수 있습니다.',
	chat: '이 작업 공간에서 유료 채팅도 허용합니다. 도구 사용 후 추가 요청과 대화 내용 압축을 포함해 모델 요청마다 별도로 요금이 청구됩니다.',
	approve: '승인하고 CinaSeek으로 돌아가기',
	revoke: '권한 취소',
	expired: '만료되었거나 이미 사용된 요청입니다. CinaSeek에서 다시 시작하세요.',
	until: '{{date}}까지',
	pending: '확인 대기 중',
	active: '연결됨',
	read: '읽기 전용',
	paid: '유료 채팅 허용',
	error:
		'연결을 확인할 수 없습니다. 페이지를 새로 고치고 계정과 작업 공간을 확인하세요.',
}
export const seekMessages = { en, zh, ja, ko }
