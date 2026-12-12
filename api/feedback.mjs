import { handleFeedbackRequest } from '../server/import-api.mjs';

export default {
  fetch(request) {
    return handleFeedbackRequest(request);
  },
};
