export function captureViewport(config,reference){
 const width=reference?.width??config.width,frameHeight=reference?.height??config.height;
 const contentHeight=frameHeight-config.designTop-config.designBottom;
 const height=config.adaptViewport===false?config.height:contentHeight+config.captureTop+config.captureBottom;
 if(!Number.isInteger(width)||!Number.isInteger(height)||contentHeight<40||height<40||height>4000)throw new Error('Обрезка оставляет недопустимую высоту окна приложения.');
 return {width,height,contentHeight};
}
