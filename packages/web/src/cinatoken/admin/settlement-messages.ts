/* Copyright (C) 2023-2026 CinaGroup. SPDX-License-Identifier: AGPL-3.0-or-later */
export const adminSettlementMessages = {
	en: {
		hint: 'Charges reflect final settlements, including conservative settlement when usage is uncertain. Historical records without settlement evidence keep their recorded amount. Metered and standard costs retain usage pricing.',
		priceSnapshot: 'Usage-priced amount',
		priceSnapshotHint:
			'Recorded price for observed usage; it may differ from the final settlement.',
	},
	zh: {
		hint: '费用按最终结算汇总；用量不明的请求可能按预留额结算。缺少结算依据的历史请求沿用已记录金额。计量和标准费用保留用量计价口径。',
		priceSnapshot: '用量计价金额',
		priceSnapshotHint: '根据已观察用量记录的计价金额，可能与最终结算不同。',
	},
	ja: {
		hint: '料金は最終精算に基づき、使用量が不明な場合は予約額による保守的な精算を含みます。精算根拠のない過去の記録は記録済み金額を保持します。計測費用と標準費用は使用量に基づく料金です。',
		priceSnapshot: '使用量に基づく料金',
		priceSnapshotHint:
			'確認された使用量の記録金額です。最終精算額と異なる場合があります。',
	},
	ko: {
		hint: '청구액은 최종 정산 기준이며 사용량이 불확실하면 예약액으로 보수적으로 정산될 수 있습니다. 정산 근거가 없는 과거 기록은 기록된 금액을 유지합니다. 측정 비용과 표준 비용은 사용량 가격 기준입니다.',
		priceSnapshot: '사용량 기준 금액',
		priceSnapshotHint:
			'확인된 사용량의 기록 금액이며 최종 정산액과 다를 수 있습니다.',
	},
}
