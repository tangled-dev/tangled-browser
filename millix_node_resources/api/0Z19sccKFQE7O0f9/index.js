import Endpoint from '../endpoint';
import updater from '../../tangled/updater';


/**
 * api start_tangled_update (Tangled overlay, registered in index.js)
 */
class _0Z19sccKFQE7O0f9 extends Endpoint {
    constructor() {
        super('0Z19sccKFQE7O0f9');
    }

    /**
     * starts downloading the available in-app update in the background and
     * returns the update status. poll get_tangled_update for progress.
     * @param app
     * @param req
     * @param res
     */
    handler(app, req, res) {
        updater.start()
               .then(status => res.send({
                   api_status: 'success',
                   ...status
               }))
               .catch(e => res.send({
                   api_status : 'fail',
                   api_message: `unexpected generic api error: (${e.message})`
               }));
    }
}


export default new _0Z19sccKFQE7O0f9();
