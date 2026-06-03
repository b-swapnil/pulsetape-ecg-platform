import { ControlledInputField } from '@/components/ControlledInputField';
import { Divider } from '@/components/Divider';
import { getColorStr } from '@/components/vendor/gluestack/gluestack-ui-provider/colors';
import { clsx } from 'clsx';
import { groupBy } from 'es-toolkit';
import { LucideProps, MinusSquareIcon, PlusSquareIcon } from 'lucide-react-native';
import { Fragment, useState } from 'react';
import { ScrollView, Text, TouchableOpacity, View } from 'react-native';

// CSV conversion: https://gchq.github.io/CyberChef/#recipe=Find_/_Replace(%7B'option':'Regex','string':'%5EFAQ.*$'%7D,'question%5C%5Ctanswer%5C%5Ctready_for_use%5C%5Ctcategory',false,false,true,false)CSV_to_JSON('%5C%5Ct','%5C%5Cr%5C%5Cn','Array%20of%20dictionaries')Jq('map(del(.ready_for_use))')JSON_Beautify('%20%20%20%20',false,true)&oenc=65001

type FAQItem = {
    question: string;
    answer: string;
    category: string;
};

const FAQItems: FAQItem[] = [
    {
        question: 'How long will my heart be monitored?',
        answer: 'Your doctor prescribes your monitor for a specific period of time. When your monitoring period is complete, this will be clearly shown on the home screen of your app.',
        category: 'Monitoring & Recording',
    },
    {
        question: 'Can I have an MRI while wearing my monitor?',
        answer: 'No. The device is not safe in an MRI machine and cannot be worn if you have an MRI. Talk with your doctor about what solution works for you.',
        category: 'Medical Procedures & Safety',
    },
    {
        question: 'Can I wear my monitor on an airplane?',
        answer: 'Yes. You can wear your monitor while flying. Keep your phone nearby with Bluetooth on, and follow airline instructions regarding phone use during the flight. If required, you can show the screening statement (located in the menu of your app) to the TSA',
        category: 'Wearing Your Monitor',
    },
    {
        question: 'Can I wear my monitor swimming?',
        answer: 'No. Your PulseTape device should not be submerged in water.',
        category: 'Wearing Your Monitor',
    },
    {
        question: 'Can I shower with my monitor?',
        answer: 'Yes. Take care to avoid directly scrubbing any portion of your device, especially the edges of the adhesive. Gently pat dry your device with a towel.',
        category: 'Wearing Your Monitor',
    },
    {
        question: 'Can I take my monitor off temporarily?',
        answer: 'If possible, you should not remove your monitor until the recording period has ended. Heart activity can only be recorded while the device is attached. Consult the Instructions for Use (IFU) included with your device if your device must be reapplied. ',
        category: 'Monitoring & Recording',
    },
    {
        question: 'My monitor fell off. What now?',
        answer: 'If your monitor falls off, follow the Instructions for Use (IFU) to reapply it as soon as possible. ',
        category: 'Monitoring & Recording',
    },
    {
        question: 'Can I stop the recording before the prescribed time?',
        answer: 'You should not stop the recording early unless directed to do so by your prescribing physician.',
        category: 'Monitoring & Recording',
    },
    {
        question: 'How do I know my monitor is working?',
        answer: 'The app continuously checks your monitor and ECG signal quality. If your monitor is not working properly or the signal is not adequate, you will be notified in the app. If you are not seeing any alerts, your monitor is working as intended.',
        category: 'Using the App',
    },
    {
        question: 'Is my monitor using Bluetooth, Wi-Fi or cellular connection?',
        answer: 'Your monitor uses Bluetooth to connect to your phone. Your phone then uses Wi-Fi or a cellular connection to upload your heart data for your physician.',
        category: 'Phone & Connectivity',
    },
    {
        question: 'What medical equipment is NOT compatible with my monitor?',
        answer: 'Do NOT wear your PulseTape monitor during the following situations:\n\t•\tMRI scans\n\t•\tExternal cardiac defibrillation\n\t•\tProcedures using high-frequency surgical equipment\n\t•\tActive implantable devices\n\nIf you are unsure whether the monitor should be removed for a procedure, ask your healthcare provider.',
        category: 'Medical Procedures & Safety',
    },
    {
        question: 'When will I have results of my study from my provider?',
        answer: 'After your recording period is complete, your data is automatically and immediately uploaded for processing. A report is then generated and sent to your doctor for review, who will share the results with you.',
        category: 'Results & Reports',
    },
    {
        question: 'Can I exercise with my PulseTape monitor?',
        answer: 'Yes. You can exercise and go about all of your normal daily activities while wearing your monitor.',
        category: 'Wearing Your Monitor',
    },
    {
        question: 'Can I go in a hot tub or sauna?',
        answer: 'No. Your device should not be submerged in water or exposed to high temperatures. ',
        category: 'Wearing Your Monitor',
    },
    {
        question: 'My monitoring time has ended. What now?',
        answer: 'Your heart data will be processed to create a report for your physician. You may dispose of the device as instructed.',
        category: 'Results & Reports',
    },
    {
        question: 'Do I need to return my monitor?',
        answer: 'No. All you need to do is dispose of your device following these instructions (link to instructions). PulseTape does not store personal information and data is removed from the device after your recording period has ended.  ',
        category: 'After Monitoring Is Complete',
    },
    {
        question: 'How do I apply my PulseTape monitor correctly?',
        answer: 'Follow the step-by-step instructions in the app or refer to the Instructions for Use (IFU) to apply your monitor correctly.',
        category: 'Getting Started',
    },
    {
        question: 'What should I do if the adhesive feels uncomfortable or irritates my skin?',
        answer: 'Remove the monitor and contact your healthcare provider for guidance.',
        category: 'Wearing Your Monitor',
    },
    {
        question: 'Can I replace the adhesive if it starts to peel?',
        answer: 'Yes. An extra adhesive patch is included with your monitor kit. Follow the Instructions for Use (IFU) to replace the adhesive correctly.',
        category: 'Wearing Your Monitor',
    },
    {
        question: 'How long does the battery last? Do I need to charge it?',
        answer: 'Your device has sufficient battery to record a 14-day monitoring period. Your device is not rechargeable.',
        category: 'Wearing Your Monitor',
    },
    {
        question: 'What do the light signals mean?',
        answer: 'Consult your Instructions for Use for different LED light signals. ',
        category: 'Wearing Your Monitor',
    },
    {
        question: 'Can I wear my monitor while sleeping?',
        answer: 'Yes. You should wear your monitor continuously during the physician-prescribed period unless directed by your physician.',
        category: 'Wearing Your Monitor',
    },
    {
        question: 'Can I carry my phone away from the monitor? How far?',
        answer: 'Yes. But your device and phone should remain in close proximity to each other at all times so that your device can transfer collected data. Your phone should be charged and accessible to avoid loss of data. ',
        category: 'Phone & Connectivity',
    },
    {
        question: 'Are X-rays or CT scans safe with my monitor?',
        answer: 'Yes, you can wear your monitor during an X-ray or CT scan. Consult with your physician before any X-ray or CT scan procedure. ',
        category: 'Medical Procedures & Safety',
    },
    {
        question: 'Do I need to keep my phone near the monitor at all times?',
        answer: 'No, however, a Bluetooth connection is required for periodic data transfer from your monitor to the phone. It is best to keep your phone close within Bluetooth connection of your monitor. ',
        category: 'Phone & Connectivity',
    },
    {
        question: "What happens if my phone loses signal, Wi-Fi, or if I'm offline?",
        answer: 'As long as your phone is on and connected to the monitor by Bluetooth, your heart data will continue to be collected. You will need cellular signal or Wi-Fi at the end of your recording period to upload your data for processing and report generation.',
        category: 'Phone & Connectivity',
    },
    {
        question: 'How will I know if my provider received my data?',
        answer: 'At the end of your prescribed recording period, you will receive a confirmation in the app notifying you that your data was successfully uploaded.',
        category: 'After Monitoring Is Complete',
    },
    {
        question: 'My monitor feels loose—what should I do?',
        answer: 'The app will alert you if the device signal is not adequate. If this happens, refer to your Instructions for Use (IFU) for reapplying the device.',
        category: 'Wearing Your Monitor',
    },
    {
        question: 'When I discard my device, does it still contain my patient information?',
        answer: 'No. The device does not save personal information.',
        category: 'After Monitoring Is Complete',
    },
    {
        question: 'Can an unauthorized user retrieve my patient information from my device during use? After use?',
        answer: 'No. Health data is protected by authentication procedures when connected. No data is maintained on the device after use. ',
        category: 'Phone & Connectivity',
    },
    {
        question: 'Can I save my device and use it again in the future?',
        answer: 'No. The device is intended for single use only.',
        category: 'After Monitoring Is Complete',
    },
    {
        question: 'What do I do if the app stops working/responding?',
        answer: 'Close the app and reopen it. If the issue continues, restart your phone. If the app still does not respond, contact customer support as noted on your app or IFU, or your healthcare provider for assistance.',
        category: 'Phone & Connectivity',
    },
    {
        question: 'Can I use/borrow a family/friend’s phone for my monitor?',
        answer: 'Yes, but the phone must stay within Bluetooth range of your PulseTape device for the entire recording period to prevent data loss.',
        category: 'Getting Started',
    },
    {
        question: 'Do I delete the app from my phone when the monitor is complete?',
        answer: 'You may delete the app after your monitoring period is complete and you have received confirmation that your data was successfully uploaded.',
        category: 'After Monitoring Is Complete',
    },
    {
        question: 'Will the monitor and app use up my data plan?',
        answer: 'The monitor uses Bluetooth to connect to your phone and does not use cellular data. Cellular or Wi-Fi data will be used while data is uploaded from your phone to create your report.',
        category: 'Phone & Connectivity',
    },
    {
        question: 'How do I review my heart rhythm?',
        answer: 'Tap the heart rhythm icon on the app home screen to view a short recording of your current heart tracing. This feature is available on a limited basis to conserve device power. They are not intended for diagnostic purposes. ',
        category: 'Using the App',
    },
    {
        question: 'I am having symptoms. Can my doctor see a report before the end of the recording period?',
        answer: 'Yes. If you are having symptoms your doctor wants to review, you can notify your provider and request an interim report. Be sure to note the time your symptoms occur in your app so your doctor can review that specific timeframe.',
        category: 'Using the App',
    },
];

const CATEGORY_ORDER = [
    'Getting Started',
    'Wearing Your Monitor',
    'Monitoring & Recording',
    'Using the App',
    'Phone & Connectivity',
    'Medical Procedures & Safety',
    'Results & Reports',
    'After Monitoring Is Complete',
] as const;

const FAQItemRow = ({ faq: { question, answer } }: { faq: FAQItem; idx: number }) => {
    const [isExpanded, setIsExpanded] = useState(false);
    const expandIconProps: LucideProps = { size: 40, strokeWidth: 1, color: getColorStr('--color-typography-200') };
    return (
        <View className="w-full flex flex-col p-4">
            {/* Header */}
            <TouchableOpacity
                className={clsx('w-full flex flex-row overflow-hidden flex-nowrap justify-between')}
                onPress={() => setIsExpanded((curr) => !curr)}
            >
                <Text className="shrink text-base">{question}</Text>
                <View className="min-w-12 flex-center">
                    {isExpanded ? <MinusSquareIcon {...expandIconProps} /> : <PlusSquareIcon {...expandIconProps} />}
                </View>
            </TouchableOpacity>

            {/* Content */}
            {isExpanded && (
                <View className="p-4">
                    <Text className="text-left text-base">{answer}</Text>
                </View>
            )}
        </View>
    );
};

export const FAQView = () => {
    const [searchText, setSearchText] = useState('');

    const normalizedQuery = searchText.trim().toLowerCase();
    const filteredItems = normalizedQuery
        ? FAQItems.filter(
              (item) =>
                  item.question.toLowerCase().includes(normalizedQuery) ||
                  item.answer.toLowerCase().includes(normalizedQuery),
          )
        : FAQItems;

    const groupedFAQs = groupBy(filteredItems, (item) => item.category);
    const categories = CATEGORY_ORDER.map((category) => [category, groupedFAQs[category] ?? []] as const).filter(
        ([, items]) => items.length > 0,
    );

    return (
        <View className="flex flex-col gap-2 flex-wrap">
            {/* View heading */}
            <View className="w-full p-4">
                <Text className="font-bold text-3xl italic">FAQs</Text>
            </View>

            <Divider />

            {/* Search */}
            <ControlledInputField
                type="text"
                placeholder="Search FAQ Items"
                onChangeText={setSearchText}
                value={searchText}
                clearButtonMode="always"
            />

            {/* List */}
            <ScrollView className="px-2 w-full">
                <View className="flex flex-col gap-2 flex-wrap">
                    {categories.map(([category, items], categoryIdx) => (
                        <Fragment key={category}>
                            {/* Category header */}
                            <View className="w-full p-4 pt-6">
                                <Text className="font-bold text-xl">{category}</Text>
                            </View>

                            {/* Category items */}
                            <View className="rounded-md shadow-brand-blue-100/30 shadow-md bg-white w-full mb-10">
                                {items.map((faq, idx) => (
                                    <Fragment key={faq.question}>
                                        <FAQItemRow faq={faq} idx={idx} />
                                        {idx < items.length - 1 && <Divider />}
                                    </Fragment>
                                ))}
                            </View>

                            {/* Divider between categories */}
                            {categoryIdx < categories.length - 1 && <Divider />}
                        </Fragment>
                    ))}
                </View>
            </ScrollView>
        </View>
    );
};
