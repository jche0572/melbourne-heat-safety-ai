// 作品集演示版的初始化（仅在 EXPO_PUBLIC_DEMO_MODE=true 的网页构建中生效）
import './demo/bootstrap';
import { registerRootComponent } from 'expo';

import App from './App';

// registerRootComponent calls AppRegistry.registerComponent('main', () => App);
// It also ensures that whether you load the app in Expo Go or in a native build,
// the environment is set up appropriately
registerRootComponent(App);



