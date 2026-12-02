#ifndef CHROME_BROWSER_UI_WEBUI_MILLIX_MILLIX_UPDATE_SOURCE_H_
#define CHROME_BROWSER_UI_WEBUI_MILLIX_MILLIX_UPDATE_SOURCE_H_

#include <string>

namespace content {
class WebUIDataSource;
}

// When this session runs an in-app update (content/browser/millix/
// millix_bundle.h), serves the files under |update_subdir| ("wallet_ui" or
// "millix_bar_ui") from the update folder instead of the copies compiled into
// the browser. |default_file| answers the root path. With |spa_fallback|,
// paths whose last segment has no file extension (client-side routes) get
// |default_file| too. Anything else, such as strings.js or files only the
// installed bundle has, is left to |source|.
void ServeMillixUiFromUpdate(content::WebUIDataSource* source,
                             const std::string& update_subdir,
                             const std::string& default_file,
                             bool spa_fallback);

#endif  // CHROME_BROWSER_UI_WEBUI_MILLIX_MILLIX_UPDATE_SOURCE_H_
