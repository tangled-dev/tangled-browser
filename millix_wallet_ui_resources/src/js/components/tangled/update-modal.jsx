import React, {Component} from 'react';
import PropTypes from 'prop-types';
import {connect} from 'react-redux';
import {Button, Modal, ProgressBar} from 'react-bootstrap';
import localforage from 'localforage';
import API from '../../api';

// Tangled overlay (millix_wallet_ui_resources in tangled-browser): in-app
// updates of the browser's JS components. The millix node downloads and
// verifies the update (millix_node_resources/tangled/updater.js); this modal
// offers it, shows progress, then asks the browser to restart into the new
// version. app-container.jsx mounts it and the sidebar's "new version" badge
// opens it (millix_wallet_ui_resources/patches).

const API_GET_TANGLED_UPDATE   = '/rc9WM4pwicZEpGcw';
const API_START_TANGLED_UPDATE = '/0Z19sccKFQE7O0f9';
const SHOW_EVENT               = 'tangled_update_show';
const CHECK_INTERVAL_MS        = 24 * 60 * 60 * 1000;
const POLL_INTERVAL_MS         = 1000;
const DISMISSED_VERSION_KEY    = 'tangled_update_dismissed_version';
// The millix bar's update link opens the wallet with ?tangled_update=1.
const OPEN_QUERY_PARAM         = 'tangled_update';
const OPEN_SESSION_KEY         = 'tangled_update_open';
const DOWNLOAD_URL             = 'https://tangled.com/browser/download.php';
const AUTO_OPEN_STATES         = [
    'available',
    'ready',
    'requires_installer'
];


// Opens the update modal from anywhere in the wallet.
export function showTangledUpdate() {
    window.dispatchEvent(new Event(SHOW_EVENT));
}


function getTangledUpdate(force_check = false) {
    return API.fetchApiMillix(API_GET_TANGLED_UPDATE, force_check ? {p0: 1} : {});
}


function startTangledUpdate() {
    return API.fetchApiMillix(API_START_TANGLED_UPDATE);
}


function formatMegabytes(bytes) {
    return `${((bytes || 0) / 1048576).toFixed(1)} MB`;
}


class TangledUpdateModal extends Component {
    constructor(props) {
        super(props);
        this.state  = {
            show         : false,
            status       : null,
            checking     : false,
            updating     : false,
            restarting   : false,
            request_error: null
        };
        this.onShow = () => this.setShow(true);
    }

    componentDidMount() {
        window.addEventListener(SHOW_EVENT, this.onShow);
        // Remember the request across the redirect to the unlock page.
        if (new URLSearchParams(window.location.search).get(OPEN_QUERY_PARAM) === '1') {
            sessionStorage.setItem(OPEN_SESSION_KEY, '1');
        }
        if (this.props.unlocked) {
            this.onUnlocked();
        }
    }

    componentDidUpdate(prevProps) {
        if (!prevProps.unlocked && this.props.unlocked) {
            this.onUnlocked();
        }
        else if (prevProps.unlocked && !this.props.unlocked) {
            // A running download keeps polling; only the periodic check stops.
            clearInterval(this.checkTimer);
            this.checkTimer = undefined;
        }
    }

    componentWillUnmount() {
        window.removeEventListener(SHOW_EVENT, this.onShow);
        clearInterval(this.checkTimer);
        clearTimeout(this.pollTimer);
    }

    setShow(show) {
        if (show && !this.state.show && !this.state.updating) {
            this.check(true);
        }
        this.setState({show});
    }

    onUnlocked() {
        if (sessionStorage.getItem(OPEN_SESSION_KEY) === '1') {
            sessionStorage.removeItem(OPEN_SESSION_KEY);
            this.setShow(true);
        }
        else {
            this.check(false).then(status => this.autoOpen(status));
        }
        clearInterval(this.checkTimer);
        this.checkTimer = setInterval(() => this.check(false).then(status => this.autoOpen(status)), CHECK_INTERVAL_MS);
    }

    check(force) {
        this.setState({checking: true});
        return getTangledUpdate(force)
            .then(response => {
                const status = response.api_status === 'success' ? response : null;
                this.setState({
                    status,
                    checking     : false,
                    request_error: status ? null : 'The millix node did not answer the update check.'
                });
                return status;
            })
            .catch(() => {
                this.setState({
                    checking     : false,
                    request_error: 'The millix node did not answer the update check.'
                });
                return null;
            });
    }

    // Opens the modal once per version unless the user chose "later".
    autoOpen(status) {
        if (!status || !AUTO_OPEN_STATES.includes(status.state) || this.state.show) {
            return;
        }
        localforage.getItem(DISMISSED_VERSION_KEY).then(dismissed_version => {
            if (dismissed_version !== status.version) {
                this.setShow(true);
            }
        }).catch(() => this.setShow(true));
    }

    later() {
        const {status} = this.state;
        if (status && status.version && !this.state.updating) {
            localforage.setItem(DISMISSED_VERSION_KEY, status.version).catch(() => {
            });
        }
        this.setShow(false);
    }

    startUpdate() {
        this.setState({
            updating     : true,
            request_error: null
        });
        startTangledUpdate()
            .then(response => {
                if (response.api_status !== 'success') {
                    return Promise.reject(response);
                }
                this.onProgress(response);
            })
            .catch(() => this.setState({
                updating     : false,
                request_error: 'The millix node did not answer. Try again in a moment.'
            }));
    }

    onProgress(status) {
        this.setState({status});
        if (status.state === 'downloading') {
            this.pollTimer = setTimeout(() => {
                getTangledUpdate()
                    .then(response => response.api_status === 'success' ? this.onProgress(response) : Promise.reject(response))
                    .catch(() => this.onProgress(status));
            }, POLL_INTERVAL_MS);
            return;
        }

        this.setState({updating: false});
        if (status.state === 'ready') {
            if (this.state.show) {
                this.restart();
            }
            else {
                this.setShow(true);
            }
        }
    }

    restart() {
        this.setState({restarting: true});
        // tangled://millix (millix_app.js) forwards this to the browser, which
        // restarts and reopens the current tabs.
        window.parent.postMessage({type: 'tangled_restart_browser'}, '*');
    }

    renderBody() {
        const {status, checking, restarting, request_error} = this.state;

        if (restarting) {
            return <p>Restarting Tangled to finish the update…</p>;
        }
        if (!status) {
            return <p>{checking ? 'Checking for updates…' : request_error || 'Checking for updates…'}</p>;
        }

        const release_notes = status.release_notes ? (
            <pre className={'tangled_update_notes'} style={{
                whiteSpace: 'pre-wrap',
                maxHeight : '240px',
                overflowY : 'auto'
            }}>{status.release_notes}</pre>
        ) : null;

        switch (status.state) {
            case 'available':
                return <>
                    <p>Tangled {status.version} is available. You are running {status.current_version}.</p>
                    <p>The update (up to {formatMegabytes(status.total_bytes)}) downloads in the background, then Tangled restarts and reopens your tabs.</p>
                    {release_notes}
                    {request_error && <p className={'text-danger'}>{request_error}</p>}
                </>;
            case 'downloading': {
                const progress = status.total_bytes > 0 ? Math.floor(status.downloaded_bytes * 100 / status.total_bytes) : 0;
                return <>
                    <p>Downloading Tangled {status.version}…</p>
                    <ProgressBar now={progress} label={`${progress}%`}/>
                    <p className={'mt-2'}>{formatMegabytes(status.downloaded_bytes)} of {formatMegabytes(status.total_bytes)}. You can keep using the wallet.</p>
                </>;
            }
            case 'ready':
                return <>
                    <p>Tangled {status.version} is downloaded. Restart Tangled to finish updating; your tabs will reopen.</p>
                    {release_notes}
                </>;
            case 'requires_installer':
                return <>
                    <p>Tangled {status.version} is available, but it can't be installed from the wallet. Download the new installer from tangled.com.</p>
                    {release_notes}
                </>;
            case 'error':
                return <>
                    <p>Tangled could not check for or download the update.</p>
                    <p className={'text-danger'}>{status.error}</p>
                </>;
            case 'up_to_date':
                return <p>Tangled is up to date ({status.current_version}).</p>;
            case 'disabled':
                return <p>Updates can't be installed from the wallet in this build. Download the latest Tangled from tangled.com.</p>;
            default:
                return <p>Checking for updates…</p>;
        }
    }

    renderFooter() {
        const {status, updating, restarting} = this.state;
        if (restarting) {
            return null;
        }
        const state = status ? status.state : null;
        const later = <Button variant="outline-default" onClick={() => this.later()}>
            {updating ? 'hide' : 'later'}
        </Button>;

        let action = null;
        if (state === 'available') {
            action = <Button variant="outline-primary" disabled={updating} onClick={() => this.startUpdate()}>
                update and restart
            </Button>;
        }
        else if (state === 'ready') {
            action = <Button variant="outline-primary" onClick={() => this.restart()}>restart now</Button>;
        }
        else if (state === 'error') {
            action = <Button variant="outline-primary" onClick={() => this.startUpdate()}>retry</Button>;
        }
        else if (state === 'requires_installer' || state === 'disabled') {
            action = <a className={'btn btn-outline-primary'} href={DOWNLOAD_URL} target={'_blank'} rel="noreferrer">
                download
            </a>;
        }

        return <>
            {action}
            {later}
        </>;
    }

    render() {
        return (
            <Modal show={this.state.show} onHide={() => this.later()}
                   animation={false}
                   backdrop={this.state.restarting ? 'static' : true}>
                <Modal.Header closeButton={!this.state.restarting}>
                    <span className={'page_subtitle'}>tangled update</span>
                </Modal.Header>
                <Modal.Body>{this.renderBody()}</Modal.Body>
                <Modal.Footer>{this.renderFooter()}</Modal.Footer>
            </Modal>
        );
    }
}


TangledUpdateModal.propTypes = {
    unlocked: PropTypes.bool
};

export default connect(
    state => ({
        unlocked: state.wallet.unlocked
    })
)(TangledUpdateModal);
