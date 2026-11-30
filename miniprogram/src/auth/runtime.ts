import { createApi } from '../api/http';
import { createWechatTransport, getWechatCode } from '../api/wechat';
import { API_ORIGIN, API_TRANSPORT, CLOUD_ENV_ID, CLOUD_SERVICE_NAME } from '../config';
import { SessionManager } from './session';

const send = createWechatTransport(API_TRANSPORT === 'cloud'
  ? { mode: 'cloud', envId: CLOUD_ENV_ID, serviceName: CLOUD_SERVICE_NAME }
  : { mode: 'origin', origin: API_ORIGIN });
export const session = new SessionManager(createApi(send), getWechatCode);
