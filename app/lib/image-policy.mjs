// Unknown media stays visible. A chart/icon on either side vetoes photo masking.
export function interchangeableImage(a,b){
 const roles=[a.imageRole,b.imageRole];
 if(roles.some(r=>['chart','icon','diagram'].includes(r)))return false;
 return roles.some(r=>['photo','avatar'].includes(r))&&roles.every(r=>!r||['unknown','photo','avatar'].includes(r));
}
