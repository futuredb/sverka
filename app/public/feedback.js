export const feedbackLabels={incorrect:'Неверное замечание',accepted:'Допустимое отличие',reset:'Возвращено в новые'};
export const feedbackReasons={'wrong-element':'Разные элементы','wrong-state':'Разные состояния','wrong-bounds':'Неверные границы','variable-data':'Допустимые данные',other:'Другое'};
export const savedDecision=(report,issueId)=>report.feedback?.matches?.[issueId]||null;
