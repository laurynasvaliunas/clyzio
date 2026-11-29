/**
 * Adopts the UIScene life cycle on iOS.
 *
 * Apps built with the iOS 27 SDK must use UIScene; without it the app dies at launch with
 * "UIScene life cycle is required for apps built with this SDK". Expo SDK 54's AppDelegate
 * template predates that rule, so this plugin patches what `expo prebuild` generates:
 *
 * - Info.plist: a single-scene UIApplicationSceneManifest pointing at SceneDelegate.
 * - AppDelegate.swift: a SceneDelegate class, and React Native started from the scene. The one
 *   exception is when expo-dev-launcher is linked (Debug builds): its app-delegate hook needs
 *   AppDelegate.window and a started factory during didFinishLaunching, so React Native still
 *   starts there and SceneDelegate moves the window onto the scene afterwards.
 * - Podfile: raises pods' iOS deployment target to the app's, because Xcode 27 rejects targets
 *   below iOS 15 (Sentry, Mapbox, RNSVG and others still declare 11-14).
 *
 * Every edit is wrapped in `@generated` markers, so re-running prebuild doesn't duplicate it.
 * If a template no longer matches (for example after an Expo SDK upgrade), prebuild fails with
 * a clear error instead of quietly producing an app that crashes at launch.
 */
const { withAppDelegate, withInfoPlist, withPodfile } = require('expo/config-plugins');

const TAG = 'clyzio-uiscene';

function block(comment, name, body) {
  return [
    `${comment} @generated begin ${TAG}-${name}`,
    body.replace(/\n$/, ''),
    `${comment} @generated end ${TAG}-${name}`,
  ].join('\n');
}

function fail(file, what) {
  throw new Error(
    `[withUIScene] Couldn't find ${what} in ${file}. The Expo template has probably changed ` +
      `(SDK upgrade?). Update plugins/withUIScene.js, or drop it if Expo now generates a ` +
      `SceneDelegate itself.`,
  );
}

// Inserts `text` as new lines before (offset 0) or after (offset 1) the first line matching `anchor`.
function insertAtLine(src, anchor, offset, text, file, what) {
  const lines = src.split('\n');
  const index = lines.findIndex((line) => anchor.test(line));
  if (index < 0) fail(file, what);
  lines.splice(index + offset, 0, ...text.split('\n'));
  return lines.join('\n');
}

// ---------------------------------------------------------------------------------------------
// Info.plist

const withSceneManifest = (config) =>
  withInfoPlist(config, (config) => {
    config.modResults.UIApplicationSceneManifest = {
      UIApplicationSupportsMultipleScenes: false,
      UISceneConfigurations: {
        UIWindowSceneSessionRoleApplication: [
          {
            UISceneConfigurationName: 'Default Configuration',
            UISceneDelegateClassName: '$(PRODUCT_MODULE_NAME).SceneDelegate',
          },
        ],
      },
    };
    return config;
  });

// ---------------------------------------------------------------------------------------------
// AppDelegate.swift

const DEV_LAUNCHER_FLAG = `
  // expo-dev-launcher is linked into Debug builds only (debugOnly in its expo-module.config.json).
  private let hasDevLauncher = NSClassFromString("EXDevLauncherController") != nil
`;

const START_REACT_NATIVE = `
    if hasDevLauncher {
      // The dev launcher's hook in super.application(_:didFinishLaunchingWithOptions:)
      // needs this window and a started factory. SceneDelegate moves the window onto
      // the scene once the scene connects.
      window = UIWindow(frame: UIScreen.main.bounds)
      factory.startReactNative(
        withModuleName: "main",
        in: window,
        launchOptions: launchOptions)
    }
    // Without the dev launcher, React Native starts in SceneDelegate instead. With the
    // UIScene life cycle a launch URL only arrives there, and React Native copies its
    // launch options once, when it starts.
`;

const ATTACH_WINDOW = `
  /// Puts the app's window on \`windowScene\`, starting React Native in it the first time.
  func attachWindow(
    to windowScene: UIWindowScene,
    launchOptions: [UIApplication.LaunchOptionsKey: Any]
  ) -> UIWindow {
    if let window {
      window.windowScene = windowScene
      window.makeKeyAndVisible()
      return window
    }
    let window = UIWindow(windowScene: windowScene)
    self.window = window
    reactNativeFactory?.startReactNative(
      withModuleName: "main",
      in: window,
      launchOptions: launchOptions)
    return window
  }
`;

const SCENE_DELEGATE = `
/// UIScene life cycle, which apps built with the iOS 27 SDK must use. UIKit now delivers
/// launch links, links and life-cycle events here instead of to the app delegate, so this
/// passes them on to AppDelegate, where Expo modules and React Native listen for them.
class SceneDelegate: UIResponder, UIWindowSceneDelegate {
  var window: UIWindow?

  private var appDelegate: AppDelegate? {
    UIApplication.shared.delegate as? AppDelegate
  }

  func scene(
    _ scene: UIScene,
    willConnectTo session: UISceneSession,
    options connectionOptions: UIScene.ConnectionOptions
  ) {
    guard let windowScene = scene as? UIWindowScene, let appDelegate else { return }

    // Rebuild the launch options an app got before scenes, so Linking.getInitialURL() keeps working.
    var launchOptions: [UIApplication.LaunchOptionsKey: Any] = [:]
    if let url = connectionOptions.urlContexts.first?.url {
      launchOptions[.url] = url
    }
    if let activity = connectionOptions.userActivities.first(where: {
      $0.activityType == NSUserActivityTypeBrowsingWeb
    }) {
      launchOptions[.userActivityDictionary] = [
        UIApplication.LaunchOptionsKey.userActivityType.rawValue: activity.activityType,
        "UIApplicationLaunchOptionsUserActivityKey": activity,
      ]
    }
    // Also hand the launch links to the app delegate, as UIKit did before scenes.
    let deliverLaunchLinks = { [weak self] in
      guard let self else { return }
      if !connectionOptions.urlContexts.isEmpty {
        self.scene(scene, openURLContexts: connectionOptions.urlContexts)
      }
      for activity in connectionOptions.userActivities {
        self.scene(scene, continue: activity)
      }
    }
    if appDelegate.window == nil {
      // React Native starts below. Deliver first: Expo Router reads expo-linking's launch URL
      // synchronously while the JS bundle starts.
      deliverLaunchLinks()
      window = appDelegate.attachWindow(to: windowScene, launchOptions: launchOptions)
    } else {
      // React Native already started (the dev launcher's early start, or the scene reconnecting).
      // Wait one turn of the main queue, so the dev launcher has finished starting up.
      window = appDelegate.attachWindow(to: windowScene, launchOptions: launchOptions)
      DispatchQueue.main.async(execute: deliverLaunchLinks)
    }
  }

  func scene(_ scene: UIScene, openURLContexts URLContexts: Set<UIOpenURLContext>) {
    guard let appDelegate else { return }
    for context in URLContexts {
      var options: [UIApplication.OpenURLOptionsKey: Any] = [.openInPlace: context.options.openInPlace]
      if let sourceApplication = context.options.sourceApplication {
        options[.sourceApplication] = sourceApplication
      }
      if let annotation = context.options.annotation {
        options[.annotation] = annotation
      }
      _ = appDelegate.application(UIApplication.shared, open: context.url, options: options)
    }
  }

  func scene(_ scene: UIScene, continue userActivity: NSUserActivity) {
    _ = appDelegate?.application(UIApplication.shared, continue: userActivity) { _ in }
  }

  func sceneDidBecomeActive(_ scene: UIScene) {
    appDelegate?.applicationDidBecomeActive(UIApplication.shared)
  }

  func sceneWillResignActive(_ scene: UIScene) {
    appDelegate?.applicationWillResignActive(UIApplication.shared)
  }

  func sceneWillEnterForeground(_ scene: UIScene) {
    appDelegate?.applicationWillEnterForeground(UIApplication.shared)
  }

  func sceneDidEnterBackground(_ scene: UIScene) {
    appDelegate?.applicationDidEnterBackground(UIApplication.shared)
  }
}
`;

// The template's unconditional start, which the dev-launcher check above replaces.
const TEMPLATE_START =
  /^[ \t]*window = UIWindow\(frame: UIScreen\.main\.bounds\)[ \t]*\n[ \t]*factory\.startReactNative\(\s*withModuleName: "main",\s*in: window,\s*launchOptions: launchOptions\)[ \t]*$/m;

function addSceneDelegate(src) {
  const file = 'AppDelegate.swift';
  if (src.includes(`@generated begin ${TAG}-`)) return src; // already applied
  if (/class\s+SceneDelegate\b/.test(src)) fail(file, 'an unpatched AppDelegate (it already has a SceneDelegate)');
  if (!TEMPLATE_START.test(src)) fail(file, 'the window + factory.startReactNative(...) block');

  let out = src.replace(TEMPLATE_START, () => block('    //', 'start', START_REACT_NATIVE.replace(/^\n/, '')));
  out = insertAtLine(
    out,
    /^\s*var reactNativeFactory: RCTReactNativeFactory\?/,
    1,
    '\n' + block('  //', 'dev-launcher-flag', DEV_LAUNCHER_FLAG.replace(/^\n/, '')),
    file,
    'the reactNativeFactory property',
  );
  out = insertAtLine(
    out,
    /^\s*\/\/ Linking API/,
    0,
    block('  //', 'attach-window', ATTACH_WINDOW.replace(/^\n/, '')) + '\n',
    file,
    'the "// Linking API" comment',
  );
  out = insertAtLine(
    out,
    /^class ReactNativeDelegate\b/,
    0,
    block('//', 'scene-delegate', SCENE_DELEGATE.replace(/^\n/, '')) + '\n',
    file,
    'class ReactNativeDelegate',
  );
  return out;
}

const withSceneDelegate = (config) =>
  withAppDelegate(config, (config) => {
    if (config.modResults.language !== 'swift') {
      fail('AppDelegate', 'a Swift AppDelegate');
    }
    config.modResults.contents = addSceneDelegate(config.modResults.contents);
    return config;
  });

// ---------------------------------------------------------------------------------------------
// Podfile

const POD_DEPLOYMENT_TARGET = `
    # Xcode 27 refuses pod targets below iOS 15; lift them to the app's deployment target.
    min_ios = podfile_properties['ios.deploymentTarget'] || '15.1'
    installer.pods_project.targets.each do |target|
      target.build_configurations.each do |bc|
        if bc.build_settings['IPHONEOS_DEPLOYMENT_TARGET'].to_f < min_ios.to_f
          bc.build_settings['IPHONEOS_DEPLOYMENT_TARGET'] = min_ios
        end
      end
    end
`;

function addPodDeploymentTarget(src) {
  const file = 'Podfile';
  if (src.includes(`@generated begin ${TAG}-`)) return src; // already applied
  const lines = src.split('\n');
  const start = lines.findIndex((line) => /^\s*react_native_post_install\(/.test(line));
  if (start < 0) fail(file, 'react_native_post_install(');
  // Insert after the call's closing parenthesis, so this runs after React Native's own setup.
  const close = lines.findIndex((line, i) => i > start && /^\s*\)\s*$/.test(line));
  if (close < 0) fail(file, 'the end of the react_native_post_install(...) call');
  lines.splice(close + 1, 0, '', ...block('    #', 'pod-deployment-target', POD_DEPLOYMENT_TARGET.replace(/^\n/, '')).split('\n'));
  return lines.join('\n');
}

const withPodDeploymentTarget = (config) =>
  withPodfile(config, (config) => {
    config.modResults.contents = addPodDeploymentTarget(config.modResults.contents);
    return config;
  });

// ---------------------------------------------------------------------------------------------

module.exports = function withUIScene(config) {
  config = withSceneManifest(config);
  config = withSceneDelegate(config);
  config = withPodDeploymentTarget(config);
  return config;
};

// Exported for tests.
module.exports.addSceneDelegate = addSceneDelegate;
module.exports.addPodDeploymentTarget = addPodDeploymentTarget;
