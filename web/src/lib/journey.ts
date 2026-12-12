export function cleanJourneyLogs(logs: any[] = []): any[] {
  const phaseLabels: Record<string, string> = {
    TRAVELING_OUT: 'Xuất phát', EXPLORING: 'Khảo sát hiện trường', RETURNING: 'Trở về Trạm 09',
    FIGHT: 'Giao tranh', COUNTERMEASURE: 'Dùng đối sách', RETREAT: 'Rút lui', NEGOTIATE: 'Thương lượng',
  };
  const translated = logs.map(log => {
    let text = String(log?.text ?? '');
    for (const [raw, label] of Object.entries(phaseLabels)) text = text.replaceAll(raw, label);
    return { ...log, at: Number(log?.at) || 0, text };
  }).sort((a,b) => a.at - b.at);
  const seen = new Set<string>();
  return translated.filter(log => {
    const key = log.text.trim();
    if (!key || seen.has(key)) return false;
    seen.add(key); return true;
  });
}
