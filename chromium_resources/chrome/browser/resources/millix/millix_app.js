let millixFrame;

function onFrameReady() {
    console.log("inframe ready");
    chrome.send('initialize', []);
}

function onLoadNodeApiConfig(apiConfig) {
    if (!millixFrame) {
        console.log("frame not ready yet");
        return;
    }
    console.log("[onLoadNodeApiConfig]", apiConfig);
    millixFrame.contentWindow.postMessage({
        type: 'update_api',
        ...apiConfig
    }, 'chrome-untrusted://millix/');
}

window.addEventListener('message', ({ data, source }) => {
    console.log("[millix_app]", data);
    switch (data.type) {
        case 'wallet_update_state':
            chrome.send('updateMillixWallet', [data]);
            break;
        case 'wallet_notification_volume':
            chrome.send('updateMillixWallet', [data]);
            break;
        case 'tangled_restart_browser':
            // Sent by the wallet's update modal once an in-app update is staged.
            if (millixFrame && source === millixFrame.contentWindow) {
                chrome.send('restartBrowser');
            }
            break;
    }
});


function refreshIframe() {
    millixFrame = document.getElementById('millix_frame');

    let page = window.location.pathname.substring(1) + window.location.search + window.location.hash;

    if (millixFrame) {
        millixFrame.src = `chrome-untrusted://millix/${page}`
    } else {
        millixFrame = document.createElement('iframe');
        millixFrame.id = 'millix_frame';
        millixFrame.allow = "clipboard-write"
        millixFrame.onload = onFrameReady;
        millixFrame.src = `chrome-untrusted://millix/${page}`
        document.body.appendChild(millixFrame);
    }
}

window.onload = refreshIframe


function locationHashChanged() {
    if (location.hash !== "") {
        refreshIframe();
    }
}
window.onhashchange = locationHashChanged;