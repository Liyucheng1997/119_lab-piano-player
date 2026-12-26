// 打包入口:双手动作(不含 3d-synthesia 用 FürElise 数据训练的 pose.json,那份只许非商用)
export { Action, ease, prepare, home } from '@engine/packages/motion/src/action'
export { clonePoseSnapshot, createPoseSnapshot, Performer } from '@engine/packages/motion/src/performer'
export { chooseFingers } from '@synthesia/src/play/fingers'
