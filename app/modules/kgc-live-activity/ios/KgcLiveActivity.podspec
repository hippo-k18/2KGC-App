# The app side of the "Today at KGC" Live Activity (T528): start, update and
# end it with ActivityKit. The widget that draws it is app/targets/live-activity.
Pod::Spec.new do |s|
  s.name           = 'KgcLiveActivity'
  s.version        = '1.0.0'
  s.summary        = 'Starts, updates and ends the KGC Live Activity.'
  s.description    = s.summary
  s.license        = 'UNLICENSED'
  s.author         = 'KGC'
  s.homepage       = 'https://www.knowledgegraph.tech/'
  s.platforms      = { :ios => '15.1' }
  s.source         = { git: '' }
  s.static_framework = true

  s.dependency 'ExpoModulesCore'

  s.source_files = '**/*.swift'
  s.pod_target_xcconfig = {
    'DEFINES_MODULE' => 'YES',
    'SWIFT_COMPILATION_MODE' => 'wholemodule'
  }
end
