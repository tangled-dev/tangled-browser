import Endpoint from '../endpoint';
import updater from '../../tangled/updater';


/**
 * api get_tangled_update (Tangled overlay, registered in index.js)
 */
class _rc9WM4pwicZEpGcw extends Endpoint {
    constructor() {
        super('rc9WM4pwicZEpGcw');
    }

    /**
     * returns the in-app update status, checking for a new version if the
     * last check is stale
     * @param app
     * @param req (p0: force_check<optional, 1 = check now>)
     * @param res
     */
    handler(app, req, res) {
        updater.check(req.query.p0 === '1' || req.query.p0 === 'true')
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


export default new _rc9WM4pwicZEpGcw();
